import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { startTourAfterOnboarding } from '../tour/tour';
import { BackHandler, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { onCatalogChanged } from '@loro/core/catalog';
import { storage } from '@loro/core/storage';
import { CHROME } from './copy';
import { Backdrop } from './art';
import { ACCENT, GROUND, TEXT } from './chrome';
import { olog, setDevOnboarding } from './flow';
import { Bird, type BirdSeat } from './scene/Bird';
import { Deck } from './scene/Deck';
import { Mood } from './scene/Mood';
import { PanelProvider, Rise, SceneContext, type Perch } from './scene/Panel';
import { Wall } from './scene/Wall';
import { notePickedShow } from '../feed/helloBus';
import { sceneSize, type DeckScene, type RowsBox, type ShowId } from './scene/layout';
import {
  INITIAL_FLOW,
  STEPS,
  visibleSteps,
  type FlowState,
  type StepId,
  type StepProps,
} from './steps';
import { usePlayerApi } from '../player/PlayerHost';
import { track } from '../platform/analytics';

/** Where the covers are on each screen; anywhere not listed, off the top. */
const DECK: Partial<Record<StepId, DeckScene>> = {
  hook: 'below',
  motivation: 'below',
  selfLevel: 'below',
  show: 'show',
  lessonIntro: 'lesson',
  tapWord: 'watch',
  wordBack: 'back',
};

/**
 * The step's position in the CANONICAL list, not in the visible one.
 *
 * The funnel report orders screens by this number, so it has to mean the same
 * thing for every user — and the visible list does not: answering "starting
 * from zero" removes three screens, which would shift every screen after it
 * up by three for that half of the population and interleave two orderings
 * into nonsense. The canonical index is fixed for the life of the build.
 */
function canonicalIndex(id: StepId): number {
  return STEPS.findIndex((step) => step.id === id);
}

/**
 * CHECKPOINT H — the onboarding host.
 *
 * HAND-ROLLED, AND THE SHAPE IS WHY. This is a LINE, not a graph: no back
 * stack to preserve, no deep links, no route params, no tabs. A navigation
 * library would model it as a stack it does not have, and both
 * @react-navigation/* and expo-router pull react-native-screens — a native
 * module, so an EAS rebuild, and specifically the module Shell.tsx already
 * documents as the one thing that would destroy the persistent WebView, since
 * detaching inactive screens natively is exactly what it exists to do. What a
 * library would buy is the slide below (Reanimated is already installed) and a
 * swipe-back gesture (not offered here). That is the whole trade.
 *
 * POSITION KEYED BY ID, NOT BY NUMBER. `currentId` is a StepId rather than an
 * index because the step list is not fixed: answering "starting from zero"
 * removes three screens from it. An index into a list that changes underneath
 * points at a different screen after the change; an id does not.
 *
 * ONE SCENE, NOT A ROW OF PAGES (Radek, 2026-12-29: "extremely smooth"). The
 * screens used to sit side by side and slide. Now they are stacked, and the
 * things that carry the eye live outside them, in layers this host owns:
 *
 *   behind   Backdrop, Mood (the show's light), Wall (screen one), Deck (the
 *            covers of the show pick and the lesson)
 *   screens  each one's pieces rise in and leave on the spot (scene/Panel.tsx)
 *   above    Bird: one Loro, flying to wherever the next screen wants him
 *
 * Every screen is still mounted from the start, so no transition waits for a
 * mount. The feed is NOT among them: this component renders instead of Shell
 * rather than inside it (App.tsx).
 */
export function Onboarding({ onDone }: { onDone: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [state, setState] = useState<FlowState>(INITIAL_FLOW);
  const [currentId, setCurrentId] = useState<StepId>('hook');

  /**
   * THE STEP LIST CAN GROW WHILE THE FLOW IS RUNNING, and only the catalog can
   * do it: the taste reel's step removes itself until a snapshot with playable
   * clips has landed (steps.tsx), which on a first launch happens somewhere in
   * the middle of the questions.
   *
   * This tick is what keeps the two halves of the navigation honest. `goBy`
   * recomputes the visible list on every move, so without a re-render here the
   * rendered row would hold twelve screens while the navigator counted
   * thirteen, and every index after the change would point at the wrong slide.
   *
   * The list only ever grows AT THE END (see tasteAvailable, which is one-way),
   * so nothing the user is standing on can move underneath them.
   */
  const [catalogTick, setCatalogTick] = useState(0);
  useEffect(
    () => onCatalogChanged(() => setCatalogTick((n) => n + 1)),
    []
  );

  /**
   * A synchronous mirror of the flow state.
   *
   * The screens patch and advance in ONE handler — pick "starting from zero",
   * then move on. React state does not update until the next render, so a
   * `next()` reading it would compute the step list from the PREVIOUS answer
   * and land on the calibration grid the answer just removed. The ref is
   * written before setState, so navigation always sees the answer that caused
   * it.
   */
  const stateRef = useRef(state);

  const steps = useMemo(() => visibleSteps(state), [state, catalogTick]);
  const index = Math.max(
    0,
    steps.findIndex((step) => step.id === currentId)
  );

  const size = useMemo(
    () => sceneSize(width, height, insets.top, insets.bottom),
    [width, height, insets.top, insets.bottom]
  );
  /** Measured by the screens themselves, once each. */
  const [seats, setSeats] = useState<Record<string, Perch>>({});
  const [rows, setRows] = useState<RowsBox>({ y: size.top + 160, height: height - size.top - 170 - size.bottom });
  const perch = useCallback((id: string, at: Perch) => {
    setSeats((prev) => {
      const old = prev[id];
      return old && old.x === at.x && old.y === at.y && old.h === at.h ? prev : { ...prev, [id]: at };
    });
  }, []);
  const scene = useMemo(() => ({ size, perch, rows: setRows }), [size, perch]);

  const seat = seats[currentId];
  const bird = useMemo<BirdSeat>(() => {
    if (currentId === 'hook') return { ...(seat ?? { x: width / 2, y: 0, h: 34 }), hidden: true };
    return seat ?? { x: width + 90, y: height * 0.3, h: 70, gone: true };
  }, [currentId, seat, width, height]);

  /** The light behind the lesson is their show's. */
  const light: ShowId | null =
    currentId === 'lessonIntro' || currentId === 'tapWord' || currentId === 'wordBack' ? state.show : null;

  /** The lesson's clips have sound; the feed still opens without. */
  const player = usePlayerApi();
  const watching = currentId === 'tapWord' || currentId === 'wordBack';
  useEffect(() => {
    if (watching) return () => player.mute();
  }, [watching, player]);

  const update = useCallback((patch: Partial<FlowState>) => {
    stateRef.current = { ...stateRef.current, ...patch };
    setState(stateRef.current);
  }, []);

  /** Mirrors currentId for the same reason stateRef mirrors state. */
  const currentIdRef = useRef<StepId>(currentId);

  /**
   * The FIRST screen, which goBy never sees.
   *
   * Arrivals are recorded by the navigator, and screen 1 is not arrived at —
   * it is where the flow starts. Without this the funnel's widest step is
   * missing entirely and every drop-off percentage is computed against the
   * second screen, which flatters the intro by exactly the number of people
   * who quit on the first one.
   *
   * Empty deps: this component mounts once per launch, and only on a launch
   * that shows onboarding at all.
   */
  useEffect(() => {
    track('onboarding_step', {
      step: 'hook',
      index: canonicalIndex('hook'),
      direction: 'forward',
    });
  }, []);

  const goBy = useCallback((delta: number) => {
    // Recomputed from the ref rather than from `steps`: the same handler may
    // have just changed which steps are in play.
    const live = visibleSteps(stateRef.current);
    const at = live.findIndex((step) => step.id === currentIdRef.current);
    const target = live[Math.min(Math.max(at + delta, 0), live.length - 1)];
    if (!target || target.id === currentIdRef.current) return false;
    currentIdRef.current = target.id;
    setCurrentId(target.id);
    olog(`step -> ${target.id}`);
    /**
     * Every ARRIVAL, including one reached by going back. Re-arrivals cannot
     * inflate the report — it counts distinct installs per step and takes the
     * MAX index for "where they stopped" — and dropping them would hide the
     * screens people actually re-read, which is a signal about the copy.
     */
    track('onboarding_step', {
      step: target.id,
      index: canonicalIndex(target.id),
      direction: delta > 0 ? 'forward' : 'back',
    });
    return true;
  }, []);

  const next = useCallback(() => {
    goBy(1);
  }, [goBy]);
  const back = useCallback(() => goBy(-1), [goBy]);

  /**
   * The web's finish(), app/welcome/page.tsx:131-134: commit the flag, then
   * leave. Skip lands here too — that is the web's behaviour, and it is the
   * right one: a user who skips has still been offered the intro, and showing
   * it again on every launch would be a nag rather than a flow.
   *
   * Note what finishing does NOT write: no startLevel if they skipped before
   * the grid, and that is correct. Feed order falls back to catalog order when
   * the level is null rather than guessing one.
   */
  const finishWith = useCallback(
    (skipped: boolean) => {
      /**
       * Recorded BEFORE setOnboarded, so the event exists even if the write
       * throws — a device that cannot commit the flag will march this user
       * through onboarding again on the next launch, and the log saying they
       * finished twice is the only evidence of it.
       *
       * `step` is where they were standing when they left, which is the whole
       * value of the skipped case: "skipped from screen 2" and "skipped from
       * screen 11" are different products failing in different ways.
       */
      track('onboarding_completed', {
        skipped,
        step: currentIdRef.current,
        index: canonicalIndex(currentIdRef.current),
        show: stateRef.current.show ?? 'none',
      });
      storage.setOnboarded();
      // Loro offers it on Home once they are in (feed/HomeHello.tsx).
      if (stateRef.current.show) notePickedShow(stateRef.current.show);
      setDevOnboarding(false);
      // Arms the first-run walkthrough for the feed this hands over to.
      startTourAfterOnboarding();
      olog(
        `finished — onboarded=1 skipped=${skipped ? 1 : 0} ` +
          `selfLevel=${storage.getSelfLevel() ?? 'none'} ` +
          `startLevel=${storage.getStartLevel() ?? 'none'} ` +
          `calibrationKnown=${storage.getCalibrationKnown().length}`
      );
      onDone();
    },
    [onDone]
  );

  /** What the steps get: reaching the end of the flow is completing it. */
  const finish = useCallback(() => finishWith(false), [finishWith]);
  /**
   * NO SKIP SINCE 1.9.5 (Radek, 2026-10-27). 19% of installs skipped on
   * screen one and skippers started trials at 2% against 13.5% for people
   * who finished; with a lesson that teaches a first word before the wall,
   * skipping threw away the part built to change their mind. finishWith
   * keeps its `skipped` flag so old and new rows stay comparable; to bring
   * Skip back, restore `finishWith(true)` on a chrome button.
   */

  /**
   * Android's hardware back walks the flow instead of closing the app —
   * returning true swallows the event. At screen 1 it returns false, so the
   * OS does its default thing (exit), which is what a user pressing back on
   * the first screen of an intro means.
   *
   * BackHandler is React Native core. iOS has no hardware back and the
   * subscription is a no-op there, but the listener is registered on both
   * rather than branching — RN's own guidance, and one code path is one thing
   * to be wrong.
   */
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () =>
      back()
    );
    return () => subscription.remove();
  }, [back]);

  const canGoBack = index > 0;

  /**
   * FULL-BLEED STEPS GET NO CHROME, and the taste reel is the only one.
   *
   * Not a styling preference: the reel mounts the real FeedScreen, whose player
   * box is published in WINDOW space while the step measures it against
   * itself, so nothing may stand above it. See StepDef.fullBleed and
   * TasteStep. (Benched since before the scene existed: if it comes back,
   * check it on a phone, the screens are stacked now rather than in a row.)
   *
   * The Skip button goes with it. That costs nothing: the step's own button
   * leaves, and Android's hardware back still walks the flow.
   */
  const fullBleed = steps[index]?.fullBleed === true;

  return (
    <SceneContext.Provider value={scene}>
      <View style={styles.root}>
        <Backdrop width={width} height={height} />
        <Mood show={light} height={height} />
        <Wall on={currentId === 'hook'} size={size} logoY={(seats.hook?.y ?? height * 0.55) - LOGO_FOOT} />
        <Deck scene={DECK[currentId] ?? 'above'} size={size} rows={rows} picked={state.show} />

        {steps.map((step, i) => (
          <View
            key={step.id}
            style={StyleSheet.absoluteFill}
            // Only the screen on stage takes touches: the others lie right
            // under it, see-through but still there to be hit.
            pointerEvents={i === index ? 'auto' : 'none'}
            accessibilityElementsHidden={i !== index}
            importantForAccessibility={i === index ? 'auto' : 'no-hide-descendants'}
          >
            <StepSlot
              id={step.id}
              Component={step.Component}
              // A screen that is not laid out for the scene (the date, the
              // plan) moves as one piece, under the progress bar.
              whole={!step.scene && !step.fullBleed}
              top={insets.top + CHROME_H}
              state={state}
              update={update}
              next={next}
              finish={finish}
              // Anything animated or timed keys off this rather than off
              // mount: every screen is mounted from the start.
              isCurrent={i === index}
              // Against the VISIBLE list, which is the only place that knows
              // where the flow actually ends. See StepProps.isLast.
              isLast={i === steps.length - 1}
            />
          </View>
        ))}

        <Bird seat={bird} waving={currentId === 'planReady'} width={width} />
        <Chrome
          shown={canGoBack && !fullBleed}
          top={insets.top}
          progress={index / Math.max(1, steps.length - 1)}
          onBack={back}
        />
      </View>
    </SceneContext.Provider>
  );
}

/** Loro's feet inside the logo, below its top edge (HookStep reports them). */
const LOGO_FOOT = 40;
const CHROME_H = 52;

/** The back arrow and the progress bar. They arrive after the first screen,
    which has nothing to go back to and nothing to measure yet. */
function Chrome({ shown, top, progress, onBack }: { shown: boolean; top: number; progress: number; onBack: () => void }) {
  const o = useSharedValue(shown ? 1 : 0);
  const p = useSharedValue(progress);
  useEffect(() => {
    o.value = withTiming(shown ? 1 : 0, { duration: 450 });
  }, [shown, o]);
  useEffect(() => {
    p.value = withTiming(progress, { duration: 800, easing: Easing.bezier(0.22, 1, 0.36, 1) });
  }, [progress, p]);
  const box = useAnimatedStyle(() => ({ opacity: o.value }));
  const fill = useAnimatedStyle(() => ({ transform: [{ scaleX: p.value }] }));
  return (
    <Animated.View style={[styles.chrome, { top }, box]} pointerEvents={shown ? 'box-none' : 'none'}>
      <Pressable
        onPress={onBack}
        disabled={!shown}
        accessibilityRole="button"
        accessibilityLabel={CHROME.back}
        accessibilityElementsHidden={!shown}
        style={({ pressed }) => [styles.back, pressed && styles.pressed]}
      >
        <Svg width={24} height={24} viewBox="0 0 24 24">
          <Path d="M15 5l-7 7 7 7" fill="none" stroke={TEXT} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Pressable>
      <View style={styles.track}>
        <Animated.View style={[styles.trackFill, fill]} />
      </View>
    </Animated.View>
  );
}

/**
 * ONE SCREEN RE-RENDERS PER TAP, NOT THIRTEEN.
 *
 * Every step is mounted at once, and each gets the whole flow state, so a
 * single answer used to re-render all of them in the same frame the move
 * started in: the tap's animation and the move both stuttered
 * (Radek, 2026-10-27). A screen off stage cannot be seen, so it keeps its
 * last render until it is on stage again; the moment it arrives, isCurrent
 * flips and it renders with the live state. The screen on stage always
 * renders, so its own answers show immediately.
 */
type SlotProps = StepProps & {
  id: StepId;
  Component: ComponentType<StepProps>;
  whole: boolean;
  top: number;
};
const LESSON_STEPS = new Set<StepId>(['lessonIntro', 'tapWord', 'wordBack']);
const StepSlot = memo(
  function StepSlot({ id, Component, whole, top, ...props }: SlotProps) {
    const panel = useMemo(() => ({ id, on: props.isCurrent }), [id, props.isCurrent]);
    return (
      <PanelProvider value={panel}>
        {whole ? (
          <Rise style={[styles.whole, { paddingTop: top }]}>
            <Component {...props} />
          </Rise>
        ) : (
          <Component {...props} />
        )}
      </PanelProvider>
    );
  },
  (prev, next) =>
    prev.Component === next.Component &&
    prev.top === next.top &&
    prev.isCurrent === next.isCurrent &&
    prev.isLast === next.isLast &&
    prev.next === next.next &&
    prev.finish === next.finish &&
    (!next.isCurrent || prev.state === next.state) &&
    // The lesson is another show's as soon as one is picked: it has to be laid
    // out before it is on stage, or the flying word has no gap to land in.
    (prev.state.show === next.state.show || !LESSON_STEPS.has(next.id))
);

const styles = StyleSheet.create({
  /** Clipped: the covers wait and leave outside the window. */
  root: { backgroundColor: GROUND, flex: 1, overflow: 'hidden' },
  whole: { flex: 1 },
  chrome: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    height: 56,
    left: 0,
    paddingLeft: 8,
    paddingRight: 20,
    position: 'absolute',
    right: 0,
  },
  back: { alignItems: 'center', height: 44, justifyContent: 'center', width: 44 },
  track: {
    backgroundColor: 'rgba(242,245,243,0.22)',
    borderRadius: 2,
    flex: 1,
    height: 4,
    overflow: 'hidden',
  },
  trackFill: { backgroundColor: ACCENT, borderRadius: 2, height: '100%', transformOrigin: 'left', width: '100%' },
  pressed: { opacity: 0.6 },
});
