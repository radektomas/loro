import { memo, useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { Animated, Easing, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { subscribeToNotificationRoute } from '../platform/notifications';
import { subscribeToWidgetTap } from '../platform/lockWidget';
import { requestWordFocus } from '../vocab/wordsView';
import { track } from '../platform/analytics';
import { launchReview } from '../feed/launchReview';
import { FeedScreen } from '../feed/FeedScreen';
import { VocabScreen } from '../vocab/VocabScreen';
import { ProgressScreen } from '../progress/ProgressScreen';
import { HomeIcon, ProgressIcon, WordsIcon } from './TabIcons';
import { TabBarHeightContext, subscribeToWordsTabPulse, tapHomeTab } from './tabBar';
import { useDueCount } from './useDueCount';
import { storage } from '@loro/core/storage';
import { getPlan } from '../progress/plan';
import { initLevelUp } from '../feed/levelUp';
import { SharePreviewHost } from '../share/SharePreview';
import { subscribeToMadridDone } from '../paywall/freePass';
import { isTouring, setTourStep, useTourStep, type TourStep } from '../tour/tour';
import { findTourReturn, startTourBack, tourReturnVideo, type TourReturn } from '../tour/tourReturn';
import { usePlayerApi } from '../player/PlayerHost';
import { TourDock } from '../tour/TourDock';
import { useFeedTour } from '../tour/FeedTour';

/**
 * The app shell: three tabs, hand-rolled.
 *
 * NO NAVIGATION LIBRARY, AND THAT IS A DECISION RATHER THAN A SHORTCUT.
 * @react-navigation/bottom-tabs and expo-router both list react-native-screens
 * as a peer dependency — a native module, so either one costs an EAS rebuild.
 * What they would buy is a back stack, deep linking and native screen
 * detachment, and this app currently wants none of the three: three sibling
 * tabs, no history, deep links deferred. react-native-screens exists precisely
 * to detach inactive screens natively, which is the one behaviour that would
 * destroy the persistent WebView. Installing it and configuring it off would be
 * the whole integration.
 *
 * ALL THREE TABS STAY MOUNTED; the inactive ones are display:'none'. Unmounting
 * the feed would throw away its scroll position and its measured player box on
 * every tab switch, and the box is what tells PlayerHost where to draw. Vocab
 * and Progress are cheap to keep alive — both read MMKV synchronously and
 * subscribe to storage.onWordsChanged, so they stay current while hidden and
 * need no refresh-on-focus.
 *
 * WHAT MAKES THIS SAFE FOR THE PLAYER is that PlayerHost is ABOVE this
 * component (App.tsx), not inside a tab. Switching tabs cannot unmount the
 * WebView, so the page's sound and rate state survive untouched. The feed tab
 * hides and pauses the player on blur; see FeedScreen.
 */

type TabKey = 'feed' | 'vocab' | 'progress';

type IconProps = { color: string; active: boolean };

const TABS: {
  key: TabKey;
  label: string;
  Icon: (props: IconProps) => ReactElement;
}[] = [
  { key: 'feed', label: 'Home', Icon: HomeIcon },
  { key: 'vocab', label: 'Words', Icon: WordsIcon },
  { key: 'progress', label: 'Progress', Icon: ProgressIcon },
];

const ACTIVE = '#5ee6a8';
const INACTIVE = 'rgba(242,245,243,0.42)';

/**
 * ALL THREE TABS RE-RENDER ON EVERY SWITCH, and one of them never needed to.
 *
 * Switching sets state HERE, so React re-renders all three children — including
 * the one whose `active` did not change. Going Feed → Words re-rendered the
 * whole Progress tree (its stats, its week strip, its per-video rows) for no
 * reason at all. Memoised, that tab is skipped entirely; the two whose `active`
 * genuinely flipped still render, as they must.
 *
 * This only works because onGoToFeed below is stable — a fresh closure per
 * render would fail every comparison and quietly undo it.
 */
/** Long enough for the answer's celebration and the "¡Llegaste!" moment. */
const MADRID_DONE_TO_WORDS_MS = 3500;

const Feed = memo(FeedScreen);

/**
 * The feed, with the walkthrough when one runs. Its own component so the player
 * subscriptions the script needs (status, clock) re-render only this and
 * never the Shell — and it stays mounted through the Words beats with a
 * quiet walkthrough, so tapping Words does not also flip the whole feed
 * back to normal (popups armed, blanks re-planned) in the same frame.
 */
function TourFeed({
  step,
  active,
  onGoToProgress,
  onGoToWords,
}: {
  step: TourStep;
  active: boolean;
  onGoToProgress: () => void;
  onGoToWords: () => void;
}) {
  const walkthrough = useFeedTour(step);
  return <Feed active={active} onGoToProgress={onGoToProgress} onGoToWords={onGoToWords} walkthrough={walkthrough} />;
}
/** Words has drawn by now. */
const TOUR_LOOK_AFTER_MS = 350;

const Vocab = memo(VocabScreen);
const Progress = memo(ProgressScreen);

export function Shell() {
  const [tab, setTab] = useState<TabKey>('feed');
  const insets = useSafeAreaInsets();
  /** Published so the recall answer bar can sit flush on the keyboard — see
      tabBar.tsx for why it cannot just use the raw keyboard height. */
  const [tabBarHeight, setTabBarHeight] = useState(0);
  /** Stable, so the memoised screens above can actually skip a render. */
  const goToFeed = useCallback(() => setTab('feed'), []);
  const goToProgress = useCallback(() => setTab('progress'), []);
  const goToWords = useCallback(() => setTab('vocab'), []);
  /**
   * Madrid finished in the feed on the free pass: after the feed's own
   * "¡Llegaste!" beat, Words, where the arrival plays and leads to the wall
   * (paywall/freePass.ts subscribeToMadridDone).
   */
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = subscribeToMadridDone(() => {
      timer = setTimeout(() => setTab('vocab'), MADRID_DONE_TO_WORDS_MS);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, []);
  /** The bubble on the Words tab — see useDueCount for what it counts. */
  const due = useDueCount();

  /**
   * THE FIRST-RUN WALKTHROUGH (tour/tour.ts). Its feed beats ride the feed's
   * walkthrough seam; the "open Words" beat lives here, on the tab bar it
   * points at: the Words tab breathes a mint ring until it is tapped.
   */
  const tourStep = useTourStep();
  const touring = isTouring(tourStep);
  /**
   * THE TIME THEY SPEND IN WORDS IS THE TIME WE HAVE (Radek, 2026-12-28: "it
   * cannot lag"). As Words opens, find the video that says their word and
   * have the player buffer it, silent, so "Show me" only has to press play.
   * After the tab has drawn, so the search never slows it. Undefined: still
   * looking.
   */
  const player = usePlayerApi();
  const [tourReturn, setTourReturn] = useState<TourReturn | null | undefined>(undefined);
  const inWordsBeats = tourStep === 'wordsHere' || tourStep === 'wordsTrain';
  useEffect(() => {
    if (!inWordsBeats) return;
    setTourReturn(undefined);
    const t = setTimeout(() => {
      const found = findTourReturn();
      setTourReturn(found);
      const video = found && tourReturnVideo(found);
      if (!video) return;
      player.warm(video.youtubeId, video.at);
      void Image.prefetch(video.poster).catch(() => {});
    }, TOUR_LOOK_AFTER_MS);
    return () => clearTimeout(t);
  }, [inWordsBeats, player]);
  // Back on the feed any other way: its own video, not the warmed one.
  useEffect(() => {
    if (tab === 'feed' && tourStep !== 'back') player.cancelWarm();
  }, [tab, tourStep, player]);
  /** The feed fades in under "Show me" instead of cutting. */
  const feedFade = useRef(new Animated.Value(1)).current;
  /** The Words beats' button, in the dock: city → word → the feed, on their word. */
  const tourNext = useCallback(() => {
    if (tourStep === 'wordsHere') setTourStep('wordsTrain');
    else if (tourStep === 'wordsTrain') {
      feedFade.setValue(0);
      startTourBack(tourReturn === undefined ? findTourReturn() : tourReturn);
      setTab('feed');
      Animated.timing(feedFade, { toValue: 1, duration: 280, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    }
  }, [tourStep, tourReturn, feedFade]);
  const ring = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (tourStep !== 'words') return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(ring, { toValue: 1, duration: 1100, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(ring, { toValue: 0, duration: 0, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [tourStep, ring]);
  // The Words beats belong to the Words tab: a user who leaves it mid-tour
  // is sent back to "open Words" rather than finding a stranded overlay.
  useEffect(() => {
    if (tab !== 'vocab' && (tourStep === 'wordsHere' || tourStep === 'wordsTrain')) {
      setTourStep('words');
    }
  }, [tab, tourStep]);

  /**
   * A saved word landing in the tab (the feed's save chip, pulseWordsTab):
   * the icon bounces and a "+1" floats up off it. Two values so a second
   * save mid-bounce restarts both cleanly.
   */
  const bounce = useRef(new Animated.Value(0)).current;
  const plusOne = useRef(new Animated.Value(0)).current;
  useEffect(
    () =>
      subscribeToWordsTabPulse(() => {
        bounce.stopAnimation();
        plusOne.stopAnimation();
        bounce.setValue(0);
        plusOne.setValue(0);
        Animated.sequence([
          Animated.timing(bounce, {
            toValue: 1,
            duration: 130,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.spring(bounce, { toValue: 0, friction: 4, tension: 160, useNativeDriver: true }),
        ]).start();
        Animated.timing(plusOne, {
          toValue: 1,
          duration: 900,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();
      }),
    [bounce, plusOne]
  );

  /**
   * Core earns the streak day when today's tally reaches the goal (storage
   * noteCorrectToday), and the goal is the plan's number — which only this
   * app knows. Written on every mount so an install from before the key
   * existed, and one whose onboarding answer changed, both grade against
   * the right number. Onboarding writes it at the answer too (steps.tsx).
   */
  useEffect(() => {
    storage.setDailyGoal(getPlan().wordsPerDay);
    initLevelUp();
  }, []);

  /**
   * A TAPPED NOTIFICATION LANDS ON A DUE WORD, NOT ON THE FEED.
   *
   * This IS the routing layer. There is no navigator to wait on: the app is
   * three sibling tabs behind a useState, so "route to review" is the same
   * launch the Review buttons in Progress and Words make, then the tab.
   *
   * IT USED TO BE enableRecallForSession() + setTab('feed'), and that was the
   * broken half of the return loop (2026-09-07): with RECALL_ENABLED true the
   * arm decided nothing, so the reminder that said "5 words ready" opened a
   * random video that spoke none of them. launchReview parks the first due
   * word the catalog will actually blank and re-cuts the feed around it —
   * see launchReview.ts.
   *
   * COLD START IS HANDLED BY SUBSCRIBING, not by a second code path.
   * subscribeToNotificationRoute drains a route parked before anything mounted,
   * which covers both a launch-from-notification and a tap that arrived during
   * onboarding, when this component was not rendered at all.
   */
  /**
   * THE LOCK SCREEN WIDGET'S TAP (platform/lockWidget.ts): Words, landed on
   * the word the widget showed, which is the path's next word to train.
   */
  useEffect(
    () =>
      subscribeToWidgetTap(() => {
        requestWordFocus();
        setTab('vocab');
      }),
    []
  );

  useEffect(
    () =>
      subscribeToNotificationRoute((route) => {
        // A trip line (the next city, the local word, the word to train)
        // lands on the map in Words; everything else on the feed's review.
        if (route === 'words') {
          setTab('vocab');
          return;
        }
        launchReview('notification');
        setTab('feed');
      }),
    []
  );

  return (
    <TabBarHeightContext.Provider value={tabBarHeight}>
    <View style={styles.root}>
      {/* Every tab rendered, inactive ones hidden. `display:'none'` keeps the
          native views alive with their state — and takes them out of the flex
          layout, so the visible one gets the whole area. A conditional render
          would drop that state instead. */}
      <View style={styles.screens}>
        <Animated.View style={[styles.screen, { opacity: feedFade }, tab !== 'feed' && styles.hidden]}>
          {/* Always the same component, so the end of the tour never remounts
              the feed (its scroll, its player box, the clip playing). */}
          <TourFeed step={tourStep} active={tab === 'feed'} onGoToProgress={goToProgress} onGoToWords={goToWords} />
        </Animated.View>
        <View style={[styles.screen, tab !== 'vocab' && styles.hidden]}>
          <Vocab active={tab === 'vocab'} onGoToFeed={goToFeed} />
        </View>
        <View style={[styles.screen, tab !== 'progress' && styles.hidden]}>
          <Progress active={tab === 'progress'} onGoToFeed={goToFeed} onGoToWords={goToWords} />
        </View>
      </View>

      <View
        style={[styles.bar, { paddingBottom: insets.bottom + 6 }]}
        onLayout={(event) => setTabBarHeight(event.nativeEvent.layout.height)}
      >
        {/* Loro's dock: the walkthrough's one voice, part of the bar so it
            covers nothing above it (tour/TourDock.tsx). */}
        {touring && <TourDock step={tourStep} canShow={tourReturn !== null} onNext={tourNext} />}
        <View style={styles.tabs}>
        {TABS.map((entry) => {
          const selected = tab === entry.key;
          return (
            <Pressable
              key={entry.key}
              onPress={() => {
                // A tap on the tab already showing is not an open.
                if (entry.key !== tab) track('tab_opened', { tab: entry.key });
                if (entry.key === 'vocab' && tourStep === 'words') setTourStep('wordsHere');
                if (entry.key === 'feed') tapHomeTab();
                setTab(entry.key);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={
                entry.key === 'vocab' && due > 0
                  ? `${entry.label}, ${due} to review`
                  : entry.label
              }
              style={({ pressed }) => [styles.tab, pressed && styles.tabPressed]}
            >
              {/* Selected state is carried three ways — colour, stroke weight
                  inside the icon, and label weight — so it survives a
                  colour-blind reading. */}
              <View>
                {entry.key === 'vocab' && tourStep === 'words' && (
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.tourRing,
                      {
                        opacity: ring.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.9, 0] }),
                        transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1.9] }) }],
                      },
                    ]}
                  />
                )}
                {entry.key === 'vocab' && (
                  <Animated.Text
                    pointerEvents="none"
                    style={[
                      styles.plusOne,
                      {
                        opacity: plusOne.interpolate({
                          inputRange: [0, 0.12, 0.65, 1],
                          outputRange: [0, 1, 1, 0],
                        }),
                        transform: [
                          { translateY: plusOne.interpolate({ inputRange: [0, 1], outputRange: [2, -16] }) },
                        ],
                      },
                    ]}
                  >
                    +1
                  </Animated.Text>
                )}
                <Animated.View
                  style={
                    entry.key === 'vocab'
                      ? {
                          transform: [
                            { scale: bounce.interpolate({ inputRange: [0, 1], outputRange: [1, 1.3] }) },
                            { translateY: bounce.interpolate({ inputRange: [0, 1], outputRange: [0, 2] }) },
                          ],
                        }
                      : undefined
                  }
                >
                  <entry.Icon color={selected ? ACTIVE : INACTIVE} active={selected} />
                </Animated.View>
                {/* The due bubble, Words tab only. A ring in the bar's own
                    colour keeps it legible over the mint of a selected icon.
                    Capped at 99+ so a long-absent user's number still fits. */}
                {entry.key === 'vocab' && due > 0 && (
                  <View
                    style={styles.badge}
                    accessibilityLabel={`${due} to review`}
                  >
                    <Text style={styles.badgeText}>{due > 99 ? '99+' : due}</Text>
                  </View>
                )}
              </View>
              <Text style={[styles.label, selected && styles.labelOn]}>
                {entry.label}
              </Text>
            </Pressable>
          );
        })}
        </View>
      </View>
      {__DEV__ && <SharePreviewHost />}
    </View>
    </TabBarHeightContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: '#0a0d0b', flex: 1 },
  /** The area above the tab bar. The slide measures its player box inside
      this, and this starts at the top of the window — which is why the box's
      coordinates still line up with the absolutely-positioned WebView now that
      PlayerHost sits at app root. */
  screens: { flex: 1 },
  screen: { flex: 1 },
  hidden: { display: 'none' },
  bar: {
    backgroundColor: '#0d110f',
    borderTopColor: 'rgba(242,245,243,0.10)',
    borderTopWidth: 1,
    paddingTop: 6,
  },
  tabs: { flexDirection: 'row' },
  tourRing: {
    borderColor: ACTIVE,
    borderRadius: 999,
    borderWidth: 2.5,
    height: 40,
    left: -8,
    position: 'absolute',
    top: -8,
    width: 40,
  },
  tab: { alignItems: 'center', flex: 1, gap: 4, paddingVertical: 4 },
  tabPressed: { opacity: 0.6 },
  label: { color: INACTIVE, fontSize: 11, fontWeight: '600' },
  /** The pill on Words: how many words wait there (useDueCount). */
  badge: {
    alignItems: 'center',
    backgroundColor: ACTIVE,
    borderColor: '#0d110f',
    borderRadius: 999,
    borderWidth: 2,
    height: 20,
    justifyContent: 'center',
    minWidth: 26,
    paddingHorizontal: 6,
    position: 'absolute',
    right: -22,
    top: -8,
  },
  badgeText: { color: '#06130d', fontSize: 11, fontVariant: ['tabular-nums'], fontWeight: '900', lineHeight: 13 },
  labelOn: { color: ACTIVE, fontWeight: '800' },
  /** Floats up off the Words icon when a saved word lands; left of the due bubble. */
  plusOne: {
    color: ACTIVE,
    fontSize: 13,
    fontWeight: '900',
    left: -22,
    position: 'absolute',
    top: -12,
  },
});
