import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  AppState,
  Image,
  LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  LinearTransition,
  cancelAnimation,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import type { Video, Word } from '@loro/core/types';
import { getCatalog, onCatalogChanged } from '@loro/core/catalog';
import { collectionVideos } from '@loro/core/catalog/collectionVideos';
import { REELS, collectionOf, findCollection, isEpisodes } from '@loro/core/collections';
import { nextOnShelf } from '@loro/core/episodeParts';
import { LAUNCH_LIFT_MAX, liftDueBlock } from '@loro/core/feedOrder';
import { storage } from '@loro/core/storage';
import { feedLevelFor, rankFeed } from '@loro/core/feedRank';
import { getFeedScores, refreshFeedScores } from './feedScores';
import { refreshCatalog } from '../platform/catalog';
import { getLikedTopics, subscribeToLikedTopics } from './topics';
import { subscribeDevVideo } from '../platform/devMenu';
import { track, trackOnce } from '../platform/analytics';
import {
  usePlayerApi,
  usePlayerBox,
  usePlayerClock,
  usePlayerStatus,
  type PlayerBox,
} from '../player/PlayerHost';
import { setStoredRate } from '../player/rate';
import { useTabBarHeight, subscribeToHomeTab } from '../shell/tabBar';
import { AuthorLine } from './AuthorLine';
import { CHIP_ROW_H, CollectionPill } from './CollectionChips';
import { EpisodeEndCard, EpisodeEndWatcher, type EpisodeScore } from './EpisodeEnd';
import { EpisodeProgressTracker } from './EpisodeProgressTracker';
import { landingIndexFor, resumeSecondsFor } from './episodeProgress';
import { getCollection, setCollection, subscribeToCollection } from './collection';
import { DayDoneCard } from './DayDoneCard';
import { LevelUpCard } from './LevelUpCard';
import { LearnedToast } from './LearnedToast';
import { SoundIcon } from './SoundIcon';
import { Karaoke } from './Karaoke';
import { NotificationPrompt } from './NotificationPrompt';
import { ReminderAsk } from './ReminderAsk';
import { FeedbackCard } from '../feedback/FeedbackCard';
import { noteVideoForFeedback } from '../feedback/feedbackBus';
import { noteCardObscured, noteFeedStage, noteFeedVideo, useCardSlotFree } from './cardPacer';
import { WidgetOffer } from './WidgetOffer';
import { RecallBar } from './RecallBar';
import { RecallHost, useHeldBlank, useRecallReplay } from './RecallHost';
import { noteReviewSlide, raiseReviewEnd, setReviewSessionBlock } from './reviewSession';
import {
  consumeReviewTarget,
  subscribeToReviewTarget,
  type ReviewTarget,
  reviewOpensAt,
} from './reviewTarget';
import { SEEK_BACK_PAD_S } from './recall';
import { SessionSavePrompt } from './SessionSavePrompt';
import { WalkthroughCoach, type CoachCardContent } from './WalkthroughCoach';
import { SeekBar } from './SeekBar';
import { ShowsHome, type OpenedFrom } from './ShowsHome';
import { WatchTime } from './WatchTime';
import { currentCueStart } from './subtitles';
import { WordSheet, type WordSheetData } from './WordSheet';

/**
 * CHECKPOINT D — the smallest real feed.
 *
 * What it proves, and nothing else: a recycling list, ONE persistent WebView
 * player over the active slide, karaoke driven by the optimistic clock, and
 * swipe-to-change-slide, all composing on a device.
 *
 * CHECKPOINT E adds the two things that turn watching into learning: sound
 * (tap-to-unmute) and tap-a-word → save. Everything D proved is kept intact —
 * muted autoplay, the pointerEvents player layer, attribution, karaoke, swipe.
 *
 * The on-screen drift/PLAYING readouts D shipped are GONE, along with the
 * 52pt of top chrome they sat in and the PlayerHost plumbing that fed them.
 * They were a lab instrument on a production screen. What they proved is
 * proved; the player area now uses the space.
 *
 * CHECKPOINT F adds in-cue fill-in-the-blank recall — BEHIND RECALL_ENABLED
 * (recall.ts), which is false by default. With the flag off, RecallHost plans
 * nothing, runs no frame callback and publishes a null context, so every line
 * below behaves exactly as checkpoint E left it.
 *
 * NOT HERE, on purpose (G): the paused-state mirror, the action rail, deep
 * links, feed ordering, onboarding hooks, the account prompt.
 */

/** Matches the web's VISIBILITY_THRESHOLD = 0.6 exactly. */
const VISIBLE_PERCENT = 60;

/** Every reel is 9:16; every episode collection is 16:9 (core/collections). */
const PLAYER_ASPECT = 9 / 16;
const EPISODE_ASPECT = 16 / 9;

/** Breathing room between the lifted player's bottom edge and the answer
    bar's top edge, in points. */
const PLAYER_LIFT_GAP = 6;

/** How often an EMPTY feed re-asks for the catalog — see the retry effect in
    FeedScreen. */
const EMPTY_RETRY_MS = 10_000;

type EmbedVideo = Video & { youtubeId: string };

/**
 * THE ONBOARDING WALKTHROUGH'S HANDLE ON THE FEED, and nothing else's.
 *
 * The taste reel drives a scripted first run through three real clips: stop on
 * a cue, ring one word, take the tap itself, then ask core to blank that same
 * word in the next clip. All of that needs to reach INSIDE the feed, and the
 * alternative — a second, simplified feed built for onboarding — is the thing
 * this whole design exists to avoid, because a demonstration that is not the
 * product demonstrates nothing.
 *
 * Bundled into one optional prop rather than five loose ones so the real feed
 * reads as it did: `walkthrough` is undefined in Shell, and every branch below
 * that mentions it is skipped. Nothing here has a default that changes feed
 * behaviour.
 */
export type FeedWalkthrough = {
  /** Ring this word, in this cue, on the ACTIVE slide. See Karaoke.spotlight. */
  spotlight: { cueIndex: number; surface: string } | null;
  /**
   * The coach card to float over the band, or null for none. Drawn by the feed
   * rather than by the step because only the feed knows where the player ends:
   * the card is anchored at the measured bandTop, which is what keeps it off
   * the frame on every device instead of on the ones a constant happened to
   * fit. See WalkthroughCoach for the full geometry argument.
   */
  coach?: CoachCardContent | null;
  /** Show the swipe hint in the same floating slot when no card is up. */
  hint?: boolean;
  hintText?: string;
  /**
   * Handed to core as the blank plan's `first`, overriding the Words tab's
   * review target (which cannot be set during onboarding anyway). This is what
   * makes the word saved in clip 1 come back in clip 2 rather than in whichever
   * video happens to say it next.
   */
  focusWord: string | null;
  /**
   * A word was SAVED through the real sheet — the sheet opened, showed its
   * gloss, and the user pressed Save.
   *
   * The script does not intercept the tap. It used to, and that was wrong: the
   * sheet is most of what this screen exists to demonstrate, and replacing it
   * with a bespoke card showed people a save flow the app does not have. So the
   * tap behaves exactly as it does in the feed and the walkthrough reacts to
   * the outcome instead.
   */
  onWordSaved?: (video: EmbedVideo, word: Word, cueIndex: number) => void;
  /**
   * Open the ACTIVE clip at this second instead of at its beginning.
   *
   * Handed to loadVideoById, which takes a start time — so the clip opens
   * there rather than seeking after it has already begun playing the intro.
   * The taste reel uses it to drop the user in a couple of seconds before the
   * word it just promised would come back, because the wait between the swipe
   * and the blank otherwise reads as the app having forgotten.
   */
  startSeconds?: number | null;
  /**
   * May the ACTIVE clip plan blue level blanks, and at most how many?
   *
   * Off for the coached clips, because a blue blank is indistinguishable from
   * the scripted one to a first-time user and can land anywhere, including
   * before the beat the script is building to. On for the last clip, capped at
   * one: by then the guided part is over, and a single blue gap is how the user
   * learns the ladder exists at all without the screen turning into a test.
   */
  levelBlanks?: boolean;
  maxLevelBlanks?: number;
  /** May the ACTIVE clip plan green recall blanks? Off for the reel's
      uncoached clips, so due words a returning device carries into
      onboarding cannot freeze a scripted beat. See RecallHost. */
  recallBlanks?: boolean;
  /** Videos that open now carry a single blue gap — see gapsRef. */
  oneBlueGap?: boolean;
  /** Videos that open now hold on the landing's word and nothing else. */
  onlyLandingWord?: boolean;
  /** Earliest second a blue blank may stop the ACTIVE clip. See RecallHost. */
  minLevelBlankAtS?: number;
  /** The word plays as itself and becomes a gap only at the freeze — a
      giveaway mode no beat currently uses. See RecallHost. */
  revealBlanksUntilHeld?: boolean;
  /** Exactly this word at exactly this cue as the blue blank, instead of the
      planner's pick. See RecallHost's scriptedLevelBlank* props. */
  scriptedLevelBlank?: { cueIndex: number; text: string } | null;
  /** Pin the focusWord blank to this cue — see RecallHost's focusCueIndex. */
  focusCueIndex?: number;
  /** Where the coach card sits: over the band (the taste reel) or at the
      foot of the feed with Loro (the first-run tour). */
  coachAnchor?: 'top' | 'bottom';
  /** Fired after a blank is graded, either kind, right or wrong. */
  onBlankResolved?: (kind: 'recall' | 'level', cueIndex: number, correct: boolean) => void;
  /** Draw the swipe hint loud — the walkthrough's full-stop moments, where
      the video is paused and the swipe is the only move left. */
  hintEmphatic?: boolean;
  /** Which slide is on screen now. Drives the script's beats. */
  onSlideChange?: (index: number, total: number) => void;
  /**
   * Hands the script a way to move the list itself, so the walkthrough's own
   * button can advance a clip rather than only ending the flow.
   *
   * Called with the controls when the list is up and with null when it goes
   * away, so a held reference can never outlive the list it drives.
   */
  registerControls?: (controls: FeedControls | null) => void;
  /** The user pulled past the last slide. Fired once per arrival at the end. */
  onPastEnd?: () => void;
};

/** What the walkthrough can ask the feed to do. */
export type FeedControls = {
  /** Move to a slide, animated, exactly as a swipe would. */
  scrollToIndex: (index: number) => void;
};

/** How far past the end counts as "tried to scroll on the last one", in points. */
const PAST_END_SLOP = 56;

/** Feed-side diagnostics. Its own tag rather than recall's flog, so filtering
    for one does not drag in the other. */
function feedLog(message: string): void {
  console.log(`[loro:feed] ${message}`);
}

/**
 * Said once per launch, the first time a hidden tab reports a zero layout.
 * Kept because it is the evidence for the guards below rather than a hunch —
 * if this never prints, the platform stopped doing it and the guards are
 * merely harmless.
 */
let hiddenLayoutNoted = false;
function noteHiddenLayout(): void {
  if (hiddenLayoutNoted) return;
  hiddenLayoutNoted = true;
  feedLog('ignoring 0x0 layout from a hidden tab (keeping the last real one)');
}

export function FeedScreen({
  active,
  reel,
  walkthrough,
  onGoToProgress,
  onGoToWords,
}: {
  active: boolean;
  /** The day-done card's "see my progress". Absent during onboarding, where
      there is no Progress tab to go to. */
  onGoToProgress?: () => void;
  /** The word-learned toast's tap. Absent during onboarding, like the above. */
  onGoToWords?: () => void;
  /**
   * SHOW EXACTLY THESE VIDEOS, IN THIS ORDER — the onboarding taste reel.
   *
   * When it is present the feed stops being a feed: no shuffle, no
   * unseen-first, no append-on-refresh, and the list is whatever these ids
   * resolve to against the live catalog. Everything BELOW this line is
   * untouched, which is the point — the taste has to be the real slide, the
   * real player and the real karaoke, or it is not a demonstration of
   * anything. See onboarding/taste.ts.
   *
   * Absent (the normal feed) every path behaves exactly as it did before.
   */
  reel?: readonly Video[];
  /** Present ONLY in onboarding's taste step. See FeedWalkthrough. */
  walkthrough?: FeedWalkthrough;
}) {
  /**
   * The order settled on for THIS mount, or null before anything has settled.
   *
   * ORDERING ONCE IS THE WHOLE CONTRACT. Re-running it on a catalog change
   * would rearrange the feed under someone already scrolling it, which is a
   * bug rather than a refresh — the web keeps the same ref for the same reason
   * (Feed.tsx:90-91).
   */
  const orderedRef = useRef<EmbedVideo[] | null>(null);

  /**
   * A reel is a FIXED list, so it needs none of the settling machinery below:
   * there is no order to preserve against a refresh, nothing to append, and
   * the caller has already resolved it against the catalog. Held in a ref so
   * the identity is stable for the effect's early return.
   */
  const reelRef = useRef(reel);
  reelRef.current = reel;

  /** The shelf — Reels, Peppa, … (core/collections). Remembered on disk. */
  const [collection, setCollectionState] = useState<string>(() => {
    if (reel) return REELS;
    return getCollection();
  });
  const collectionRef = useRef(collection);
  collectionRef.current = collection;
  useEffect(() => subscribeToCollection(setCollectionState), []);

  const [videos, setVideos] = useState<EmbedVideo[]>(() => {
    if (reel) return embedsFrom(reel as Video[]);
    const ordered = listFor(collection, sourceVideos());
    // An EMPTY list settles nothing — see the note on the effect below.
    if (ordered.length > 0) orderedRef.current = ordered;
    return ordered;
  });

  /**
   * A NEW SHELF IS A NEW FEED: the list is rebuilt from scratch (reels
   * reshuffled, episodes in order) and FeedBody remounts its list at the
   * top on the same change. Skipped on mount — the initial state above
   * already built it, and building twice would shuffle twice.
   */
  const firstShelfRef = useRef(true);
  const cutForRef = useRef<string | null>(null);
  const switchShelfFor = useCallback((shelf: string, landingId: string | null) => {
    cutForRef.current = landingId;
    setCollection(shelf);
  }, []);
  useEffect(() => {
    if (firstShelfRef.current) {
      firstShelfRef.current = false;
      return;
    }
    if (reelRef.current) return;
    let next = listFor(collection, sourceVideos());
    // A review that had to change shelf first (FeedBody) gets its re-cut now.
    const landingId = cutForRef.current;
    cutForRef.current = null;
    if (landingId && collection === REELS) {
      const cut = liftDueBlock(next, storage.getSavedWords(), { landingId });
      next = cut.videos;
      setReviewSessionBlock(cut.block);
    }
    orderedRef.current = next.length > 0 ? next : null;
    setVideos(next);
  }, [collection]);

  /**
   * The catalog arrives from the Supabase snapshot shortly after boot and the
   * seam announces it. Two shapes of change reach here, and they are handled
   * differently on purpose.
   *
   * WHAT THE GROWTH ACTUALLY LOOKS LIKE, because "8 → 216" is not what the
   * feed sees. embedsFrom keeps only videos with a youtubeId, and NONE of the
   * 8 bundled seed clips has one (verified: 8 seed videos, 0 with an id). So a
   * first-ever launch renders an EMPTY feed and the first refresh takes it
   * 0 → 208. There is no provisional content on screen to disturb, which is
   * why settling on the first non-empty list is safe rather than a reshuffle:
   * the alternative — settling an empty order at mount — would freeze the feed
   * empty for the session.
   *
   * A returning device never sees that at all: the cached snapshot is parsed
   * synchronously during boot (platform/catalog.ts installCachedCatalog), so
   * the first render already holds all 208 and the mount settles them.
   *
   * ONCE SETTLED, THE ORDER IS APPEND-ONLY. New arrivals are ordered among
   * themselves and go on the end; nothing above them moves.
   *
   * REMOVALS ARE HONOURED, unlike on the web. A refresh can drop a video —
   * that is exactly what the denylist does (platform/denylist.ts) — and a
   * settled order that kept its own copy would go on rendering content the
   * refresh just took away. Anything missing from the incoming catalog is
   * dropped from the settled order before the append.
   */
  useEffect(
    () =>
      onCatalogChanged(() => {
        setVideos((current) => {
          // A reel is fixed for the life of the step — a catalog refresh must
          // not reorder or extend the three clips someone is mid-swipe through.
          if (reelRef.current) return current;

          // Episode shelves are in file order and have no settled order to
          // protect; a refresh simply rebuilds them.
          if (isEpisodes(collectionRef.current)) {
            const next = listFor(collectionRef.current, sourceVideos());
            orderedRef.current = next.length > 0 ? next : null;
            return next;
          }

          const incoming = sourceVideos().filter((v) => collectionOf(v) === REELS);
          const settled = orderedRef.current;

          if (!settled) {
            const ordered = orderFeed(incoming);
            if (ordered.length > 0) orderedRef.current = ordered;
            return ordered;
          }

          const live = new Set(incoming.map((video) => video.id));
          const kept = settled.filter((video) => live.has(video.id));
          const placed = new Set(kept.map((video) => video.id));
          const fresh = incoming.filter((video) => !placed.has(video.id));

          // Same list: return the SAME array so nothing re-renders. A refresh
          // that finds an unchanged snapshot still re-installs it, so this is
          // the common case, not an edge one.
          if (kept.length === settled.length && fresh.length === 0) return settled;

          const next = fresh.length > 0 ? [...kept, ...orderFeed(fresh)] : kept;
          orderedRef.current = next;
          feedLog(
            `catalog change: +${fresh.length} appended, ` +
              `-${settled.length - kept.length} removed, ${next.length} total`
          );
          return next;
        });
      }),
    []
  );

  /**
   * REFRESH ON DEMAND (Radek, 2026-10-06: "a possibility to refresh the
   * feed"). Asks for the newest catalog (the pointer is a ~100-byte GET;
   * capped so a dead network cannot hang the spinner), then re-ranks the
   * whole reels shelf from scratch: unseen first — what you just watched
   * drops behind everything new — good first, a different order each time.
   * FeedBody lands the new list on its first slide (refreshKey).
   */
  const [refreshing, setRefreshing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshingRef = useRef(false);
  const refreshFeed = useCallback(async (how: 'button' | 'topics', onScreenId?: string | null) => {
    if (refreshingRef.current || reelRef.current || collectionRef.current !== REELS) return;
    refreshingRef.current = true;
    setRefreshing(true);
    const started = Date.now();
    const before = new Set((orderedRef.current ?? []).map((v) => v.id));
    await Promise.race([refreshCatalog(), new Promise((r) => setTimeout(r, REFRESH_WAIT_MS))]);
    const ranked = listFor(REELS, sourceVideos());
    // The video on screen never opens the fresh list: "new reels" that
    // start with the one you were watching read as nothing happened.
    const next =
      onScreenId && ranked[0]?.id === onScreenId
        ? [...ranked.filter((v) => v.id !== onScreenId), ranked[0]]
        : ranked;
    // Long enough to read as "something happened", never a wait.
    const rest = REFRESH_MIN_MS - (Date.now() - started);
    if (rest > 0) await new Promise((r) => setTimeout(r, rest));
    if (collectionRef.current === REELS && next.length > 0) {
      orderedRef.current = next;
      setVideos(next);
      setRefreshKey((k) => k + 1);
    }
    const fresh = next.filter((v) => !before.has(v.id)).length;
    track('feed_refreshed', { how, fresh });
    feedLog(`refresh (${how}): ${next.length} re-ranked, ${fresh} new to this session`);
    refreshingRef.current = false;
    setRefreshing(false);
  }, []);

  /**
   * TOPICS CHANGED IN SETTINGS (Progress): the reels re-rank the next time the
   * feed is on screen — the change is felt on arrival, not mid-video.
   */
  const topicsDirtyRef = useRef(false);
  useEffect(() => subscribeToLikedTopics(() => {
    topicsDirtyRef.current = true;
  }), []);
  useEffect(() => {
    if (!active || !topicsDirtyRef.current) return;
    topicsDirtyRef.current = false;
    void refreshFeed('topics');
  }, [active, refreshFeed]);

  /**
   * A REVIEW LAUNCH RE-CUTS THE FEED AROUND ITS LANDING (2026-09-07).
   *
   * The settled order is append-only for a user who is scrolling it — but a
   * review launch arrives from another tab, or from a reminder tap, and the
   * list is about to be remounted at the landing anyway (FeedBody's jump).
   * That is the one moment a re-cut costs nothing, and it is the moment the
   * old feed failed: after the landing's word, the next videos were random
   * and almost never spoke another due one. liftDueVideos puts the landing
   * first, then the videos that will actually blank a due word, then the
   * rest — each group in its existing shuffled order. Core carries the
   * reasoning and the cap.
   *
   * Skipped for a reel (fixed by definition) and for a landing that is not in
   * this feed (pruned or starter-only — FeedBody logs that case).
   */
  useEffect(
    () =>
      subscribeToReviewTarget((target) => {
        setVideos((current) => {
          if (reelRef.current) return current;
          if (!current.some((video) => video.id === target.videoId)) return current;
          // A show keeps its order: "next" on it means the next part.
          if (isEpisodes(collectionRef.current)) return current;
          const { videos: next, block } = liftDueBlock(current, storage.getSavedWords(), {
            landingId: target.videoId,
          });
          orderedRef.current = next;
          // The session lives in these; swiping past the last one ends it.
          setReviewSessionBlock(block);
          feedLog(`review launch: feed re-cut around "${target.word}" (${block.length} lifted)`);
          return next;
        });
      }),
    []
  );

  /**
   * WHILE THE LIST IS EMPTY, KEEP ASKING FOR THE CATALOG.
   *
   * An empty list here means the first snapshot download has never landed —
   * the bundled seed carries nothing embeddable (see embedsFrom). finishBoot's
   * refresh runs once per launch, so if THAT attempt failed offline, nothing
   * else would ever fill this screen until the next cold start. The interval
   * is cheap (the pointer probe is ~100 bytes, refreshCatalog never throws,
   * and a repeatedly-broken blob backs off on its hash inside refreshCatalog,
   * not here) and it removes itself: a successful refresh lands through
   * onCatalogChanged above, the list fills, and the cleanup runs on the next
   * render.
   */
  const emptyFeed = videos.length === 0;
  useEffect(() => {
    if (!emptyFeed) return;
    const id = setInterval(() => void refreshCatalog(), EMPTY_RETRY_MS);
    return () => clearInterval(id);
  }, [emptyFeed]);

  /**
   * The player area's rect inside a slide, reported by the active slide's
   * onLayout. NOT a constant: the band below it sizes itself to its content and
   * the player takes the remainder, so the only honest way to know this box is
   * to let flexbox decide and read the answer back.
   *
   * The web file's warning applies verbatim — an earlier version there
   * hardcoded a band height, and the UI painted straight over the player, which
   * is the exact embed-terms violation this layout exists to prevent. Never
   * replace this measurement with a constant.
   */
  const [area, setArea] = useState<{ y: number; width: number; height: number } | null>(
    null
  );

  const onAreaLayout = useCallback((event: LayoutChangeEvent) => {
    const { y, width, height } = event.nativeEvent.layout;
    /**
     * ⚠️ A HIDDEN TAB MEASURES ZERO, AND ZERO IS NOT A MEASUREMENT.
     *
     * Shell hides the inactive tabs with `display:'none'`, which takes them
     * out of Yoga's layout entirely — so leaving this tab reports 0x0 here.
     * Accepting it collapsed the player box to nothing and made the WebView
     * resize to 0x0 and back on every single tab switch, which is most of why
     * moving between Feed, Words and Progress felt slow.
     *
     * The last real measurement is still true: the player area has not
     * changed size, the tab is simply not on screen. Ignoring the zero keeps
     * it, and the geometry is ready the instant the tab comes back.
     */
    if (width <= 0 || height <= 0) {
      noteHiddenLayout();
      return;
    }
    setArea((prev) =>
      prev && prev.y === y && prev.width === width && prev.height === height
        ? prev
        : { y, width, height }
    );
  }, []);

  /**
   * The 9:16 box centred in that area — the same arithmetic the slide uses for
   * its poster and tap surface, so the WebView lands exactly on top of them.
   */
  /**
   * The shelf ON SCREEN, read off the list rather than the choice: a new
   * shelf's list arrives a render after its id, and a feed that changed shape
   * before its videos did loaded one wrong video on the way.
   */
  const shownShelf = videos[0] ? collectionOf(videos[0]) : collection;
  const episodes = isEpisodes(shownShelf);
  const box = useMemo(() => {
    if (!area) return null;
    // Reels: the 9:16 box centred in the area. Episodes: 16:9 across the
    // full width at the TOP of the area — the slide gives that area exactly
    // this height (Slide's playerArea), so centred and top-aligned agree.
    const aspect = episodes ? EPISODE_ASPECT : PLAYER_ASPECT;
    let height = area.height;
    let width = height * aspect;
    if (width > area.width) {
      width = area.width;
      height = width / aspect;
    }
    return {
      left: (area.width - width) / 2,
      top: area.y + (episodes ? 0 : (area.height - height) / 2),
      width,
      height,
    };
  }, [area, episodes]);

  /**
   * The first pixel below the player area — where the band begins.
   *
   * Taken from the MEASURED area rather than from `box`, because the 9:16 box
   * is centred inside that area and can leave letterbox gaps above and below
   * it. Anything drawn from the box's bottom edge would land inside the region
   * reserved for the player on those devices; the band's own top edge cannot.
   */
  const bandTop = area ? area.y + area.height : null;

  // Nothing to render a feed FROM — show the honest waiting state instead of
  // a black screen. Everything inside FeedBody assumes at least one slide.
  // An empty EPISODE shelf is a different fact (nothing published there yet)
  // and keeps the chips, so the user can leave it.
  if (emptyFeed) {
    if (!reel && collection !== REELS) {
      return <EmptyShelf collection={collection} onPick={setCollection} />;
    }
    return <EmptyFeed />;
  }

  return (
    <FeedBody
      videos={videos}
      box={box}
      bandTop={bandTop}
      active={active}
      walkthrough={walkthrough}
      collection={shownShelf}
      episodes={episodes}
      onSwitchShelf={switchShelfFor}
      showChips={!reel}
      refreshing={refreshing}
      refreshKey={refreshKey}
      onRefresh={reel || collection !== REELS ? undefined : refreshFeed}
      onAreaLayout={onAreaLayout}
      onGoToProgress={onGoToProgress}
      onGoToWords={onGoToWords}
    />
  );
}

/**
 * Today's correct answers and the goal, kept current: an answer changes the
 * words (storage.onWordsChanged), and midnight or a day away is caught on
 * foreground.
 */
function useTodayProgress(): { count: number; goal: number } {
  const read = () => ({ count: storage.getTodayCorrect(), goal: storage.getDailyGoal() });
  const [today, setToday] = useState(read);
  useEffect(() => {
    const refresh = () =>
      setToday((prev) => {
        const next = read();
        return next.count === prev.count && next.goal === prev.goal ? prev : next;
      });
    const unsub = storage.onWordsChanged(refresh);
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      unsub();
      app.remove();
    };
  }, []);
  return today;
}

/** A refresh waits this long for the catalog pointer before re-ranking what it has. */
const REFRESH_WAIT_MS = 3000;
/** ...and shows "Refreshing" at least this long, so the tap visibly did something. */
const REFRESH_MIN_MS = 1100;

/** How long the quick case gets before EmptyFeed admits something is wrong. */
const SLOW_HINT_MS = 6000;

/**
 * The first-ever launch, before the catalog snapshot has ever downloaded.
 *
 * A returning device never sees this (the cached snapshot installs
 * synchronously at boot), and a first launch on a working connection sees it
 * for around a second — the refresh was kicked at finishBoot, while the user
 * was still walking through onboarding. What this screen really exists for is
 * the failure tail: no network on a first run. It starts as a plain loading
 * state, and only once the quick case has had its chance does it name the
 * likely cause and offer a manual retry on top of the automatic one
 * FeedScreen already runs.
 */
/** A show with nothing on it: a way back to the reels. */
function EmptyShelf({ collection, onPick }: { collection: string; onPick: (id: string) => void }) {
  return (
    <View style={styles.emptyRoot}>
      <Text style={styles.emptyTitle}>{findCollection(collection).label}</Text>
      <Text style={styles.emptyBody}>Nothing here yet. Episodes are on the way.</Text>
      <Pressable
        onPress={() => onPick(REELS)}
        accessibilityRole="button"
        style={({ pressed }) => [styles.emptyCta, pressed && styles.emptyCtaPressed]}
      >
        <Text style={styles.emptyCtaText}>Watch reels</Text>
      </Pressable>
    </View>
  );
}

function EmptyFeed() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), SLOW_HINT_MS);
    return () => clearTimeout(id);
  }, []);

  return (
    <View style={styles.emptyRoot}>
      <ActivityIndicator color="#5ee6a8" />
      <Text style={styles.emptyTitle}>Getting your videos…</Text>
      {slow && (
        <>
          <Text style={styles.emptyBody}>
            The first load needs an internet connection. It keeps retrying on
            its own — or give it a nudge.
          </Text>
          <Pressable
            onPress={() => void refreshCatalog()}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.emptyCta,
              pressed && styles.emptyCtaPressed,
            ]}
          >
            <Text style={styles.emptyCtaText}>Try again</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

/**
 * The feed's order for this session: THE RANKED FEED (core/feedRank;
 * Radek, 2026-10-03: "unseen videos first, but good unseen videos").
 *
 * Unseen before seen, strictly; within each, a weighted shuffle by how
 * everyone watched each video (feedScores), so strong videos lead far more
 * often but the order still changes every launch; videos the data benched
 * go last. It replaced a flat shuffle that could open on yesterday's video
 * and met the worst clips as often as the best (median watched 24%, 22%
 * skipped inside three seconds, measured 2026-10-03).
 *
 * Nothing here is persisted: a fresh order per session is still the point.
 */
function orderFeed(list: EmbedVideo[]): EmbedVideo[] {
  if (list.length > 0) feedLog(`order: ranking ${list.length}`);
  refreshFeedScores();
  const scores = getFeedScores();
  const ranked = rankFeed(list, {
    watchedIds: new Set(storage.getWatchedVideoIds()),
    scores,
    // What they said they like watching leans the order (onboarding 'topics').
    liked: new Set(getLikedTopics()),
    // Beginners open on slow videos, strong speakers on native speed: the
    // onboarding level, raised as their blue-blank tier climbs (no level —
    // a skipped onboarding — is a beginner).
    level: feedLevelFor(storage.getStartLevel(), storage.getLevelState().level),
  });
  // Then the first few that will ask a word you saved go on top (core
  // LAUNCH_LIFT_MAX carries the why). Ranked order holds inside both groups.
  // Benched videos are never lifted: a word is no reason to open on a clip
  // the data sent to the back.
  const benched = new Set(scores.benched);
  const { videos, block } = liftDueBlock(
    ranked.filter((v) => !benched.has(v.id)),
    storage.getSavedWords(),
    { max: LAUNCH_LIFT_MAX }
  );
  if (block.length > 0) feedLog(`order: ${block.length} video(s) with due words lifted to the top`);
  return [...videos, ...ranked.filter((v) => benched.has(v.id))];
}

/**
 * Everything the feed could show: the published snapshot plus the shelves,
 * which ship INSIDE the binary (core/catalog/collectionVideos.ts). The
 * shelves were dev-only until 2026-09-22, when Radek decided to ship the
 * Peppa update; they stay out of the published snapshot on purpose — a
 * 1.4.0 app reads that snapshot and knows nothing of collections, so an
 * episode in it would land inside the old reels feed. Bundled, an episode
 * is only ever seen by a build that can shelve it.
 */
function sourceVideos(): EmbedVideo[] {
  const base = embedsFrom(getCatalog());
  const have = new Set(base.map((v) => v.id));
  return [...base, ...embedsFrom(collectionVideos).filter((v) => !have.has(v.id))];
}

/** The shelf's list: reels shuffled by orderFeed, episodes in file order. */
function listFor(collection: string, source: EmbedVideo[]): EmbedVideo[] {
  const mine = source.filter((v) => collectionOf(v) === collection);
  return isEpisodes(collection) ? mine : orderFeed(mine);
}

function embedsFrom(catalog: Video[]): EmbedVideo[] {
  // EMBEDS ONLY, and this is a data fact rather than a preference: 0 of the 8
  // seed clips carry a youtubeId, and their src is a WEB-RELATIVE path
  // ('/videos/….mp4') that resolves to nothing on a phone. There is no id for
  // loadVideoById to take, so a seed slide would be a permanently black player.
  // The other 208 are embeds with absolute i.ytimg.com posters that work as-is.
  return catalog.filter((video): video is EmbedVideo => Boolean(video.youtubeId));
}

function FeedBody({
  videos,
  box,
  bandTop,
  active,
  walkthrough,
  collection,
  episodes,
  onSwitchShelf,
  showChips,
  onAreaLayout,
  onGoToProgress,
  onGoToWords,
  onRefresh,
  refreshing = false,
  refreshKey = 0,
}: {
  /** The reels shelf's refresh (button and pull); absent elsewhere. */
  onRefresh?: (how: 'button' | 'topics', onScreenId?: string | null) => void;
  refreshing?: boolean;
  /** Bumped by each refresh: the new list lands on its first slide. */
  refreshKey?: number;
  videos: EmbedVideo[];
  box: Omit<PlayerBox, 'visible'> | null;
  bandTop: number | null;
  /** Is the feed the visible tab? Gates the player, the karaoke loop and the
      blank hold — everything that should go quiet behind another screen. */
  active: boolean;
  walkthrough?: FeedWalkthrough;
  onAreaLayout: (event: LayoutChangeEvent) => void;
  onGoToProgress?: () => void;
  onGoToWords?: () => void;
  /** The shelf on show, whether it is landscape episodes, and whether the
      chip row is drawn (never during the onboarding reel). */
  collection: string;
  episodes: boolean;
  /** Change shelf; the second argument is a review's landing on the new one. */
  onSwitchShelf: (shelf: string, landingId: string | null) => void;
  showChips: boolean;
}) {
  const insets = useSafeAreaInsets();
  // An episode shelf opens on the episode it was last on (episodeProgress.ts).
  const [activeIndex, setActiveIndex] = useState(() =>
    episodes ? landingIndexFor(collection, videos) : 0
  );
  /**
   * WHERE A FRESH LIST STARTS. FlashList reads `initialScrollIndex` once, at
   * mount, so this has to hold the truth at every moment a mount could happen
   * — which is why it is written during render rather than from an effect.
   *
   * It earns its keep twice: it is how the review jump lands (see below), and
   * it also means that if this list is ever torn down and rebuilt, it comes
   * back where the user left it instead of at the top.
   */
  const mountIndexRef = useRef(0);
  /** Bumped to force a remount — the review jump's whole mechanism. */
  const [listGeneration, setListGeneration] = useState(0);

  /** Today's goal, for the dots beside the pill. Moves with every answer. */
  const today = useTodayProgress();
  /** The index a jump is waiting on — see applyViewableIndex. */
  const jumpTargetRef = useRef<number | null>(null);
  /**
   * A REFRESHED FEED STARTS AT ITS TOP, IN THE SAME RENDER AS THE NEW LIST.
   * This was an effect first, and that was a bug Radek felt ("the refresh
   * made my app bug"): the new list rendered once with the OLD index, so the
   * player loaded whatever video now sat at that index, then the effect moved
   * to 0 and it loaded again. Adjusting state during render (React's derived-
   * state pattern) throws that render away before anything commits.
   */
  const [seenRefresh, setSeenRefresh] = useState(refreshKey);
  if (seenRefresh !== refreshKey) {
    setSeenRefresh(refreshKey);
    mountIndexRef.current = 0;
    jumpTargetRef.current = null;
    setActiveIndex(0);
    setListGeneration((g) => g + 1);
  }
  /**
   * A NEW SHELF LANDS IN THE SAME RENDER TOO, on the video that was asked for,
   * else the one it was last on, else its top. This was two effects, and the
   * player loaded the shelf's first video on the way to the right one.
   */
  const askedRef = useRef<string | null>(null);
  const [seenShelf, setSeenShelf] = useState(collection);
  if (seenShelf !== collection) {
    const asked = askedRef.current ? videos.findIndex((v) => v.id === askedRef.current) : -1;
    askedRef.current = null;
    const index = asked >= 0 ? asked : episodes ? landingIndexFor(collection, videos) : 0;
    setSeenShelf(collection);
    mountIndexRef.current = index;
    jumpTargetRef.current = index;
    setActiveIndex(index);
    setListGeneration((g) => g + 1);
  }
  /**
   * A SWIPE IS IN FLIGHT — finger down OR still settling. Both halves matter,
   * and the second one is what this used to get wrong.
   */
  const [dragging, setDragging] = useState(false);
  const [pageHeight, setPageHeight] = useState(0);

  /**
   * CHECKPOINT F. How many points of the window, from the bottom, the
   * keyboard and the recall answer bar take while the user types — see
   * LIFT_PLAYER_WHILE_TYPING in recall.ts. The player yields by sliding UP
   * just clear of that line (the lift on the box below), so the paused
   * frame stays on screen instead of the poster.
   */
  const [playerCovered, setPlayerCovered] = useState(0);
  const { height: windowHeight } = useWindowDimensions();

  /**
   * The hide, for the cards and the notification explainer. HELD SEPARATELY
   * from playerCovered on purpose: that one is RecallHost's to write, and
   * two writers on one flag would race, with whichever lowered it last
   * winning while the other overlay was still up.
   */
  const [promptObscured, setPromptObscured] = useState(false);
  // The pacer spaces the asks out from whatever last held the screen (cardPacer.ts).
  useEffect(() => {
    noteCardObscured(promptObscured);
  }, [promptObscured]);
  const feedbackSlot = useCardSlotFree('feedback');

  /**
   * The tapped word, or null. Held HERE rather than in the slide because the
   * sheet must render outside the FlashList — a recycled cell would take the
   * sheet down with it mid-swipe.
   */
  const [sheet, setSheet] = useState<WordSheetData | null>(null);
  /**
   * Stable, and that is the whole point of it taking the video as an argument.
   * As an inline closure per slide it changed identity on every render of this
   * component, which defeated Slide's memo and re-rendered every mounted cell
   * on a tab switch — the cells were the last big cost in that switch.
   */
  const handleWordTap = useCallback(
    (video: EmbedVideo, word: Word, cueIndex: number) =>
      setSheet({ video, word, cueIndex }),
    []
  );

  /**
   * The sheet's own data, mirrored so the save callback can name the video.
   *
   * WordSheet reports a save as a bare string — that is all its toast needs —
   * while the walkthrough needs the video and the cue the word came from, to
   * find the entry that was just written. The panel has usually closed by then,
   * so the ref rather than the state.
   */
  const sheetRef = useRef<WordSheetData | null>(null);
  sheetRef.current = sheet;

  const onWordSaved = walkthrough?.onWordSaved;
  const handleSheetSaved = useCallback(() => {
    const data = sheetRef.current;
    if (data) onWordSaved?.(data.video as EmbedVideo, data.word, data.cueIndex);
  }, [onWordSaved]);


  // Read once per mount, exactly as the web's Feed does: /profile is a separate
  // screen, so returning here remounts with the new value.
  const language = useMemo(() => storage.getLanguage(), []);

  // Hoisted out of the JSX below on purpose: the FlashList is rendered
  // conditionally on pageHeight, and a hook called inside that branch would run
  // on some renders and not others — "rendered more hooks than during the
  // previous render", thrown the moment the layout lands.
  /**
   * JUMP TO THE VIDEO THE WORDS TAB ASKED FOR.
   *
   * ⚠️ THIS MUST NOT DEPEND ON SCROLL TIMING, and two attempts at it did.
   * Shell keeps every tab mounted and hides the inactive ones with
   * `display:'none'`, which takes them OUT OF LAYOUT — so at the moment Words
   * makes the request this list has no geometry and `scrollToIndex` is a
   * no-op, while `setActiveIndex` applies regardless. The player dutifully
   * loaded the target video under a list still parked on another slide, which
   * from the sofa is exactly "it dropped me on a random word". Waiting for
   * `active` and a measured height fixed the ordering but not the fragility:
   * the scroll still had to land on a list that had just been re-added to
   * layout that same frame, and a scroll that silently misses looks identical
   * to no jump at all.
   *
   * SO THE LIST IS REMOUNTED AT THE TARGET instead of asked to travel to it.
   * `initialScrollIndex` is read during mount, before anything is on screen,
   * so there is no frame in which the wrong slide is showing and nothing to
   * race: the list simply comes into existence already there. The remount
   * costs the recycled cells of a feed the user is leaving anyway, and is
   * invisible because it happens in the same breath as the tab appearing.
   *
   * The request is still PARKED until `active` and a measured `pageHeight`
   * say the list can exist at all — below that, there is nothing to mount.
   */
  const [pendingTarget, setPendingTarget] = useState<ReviewTarget | null>(() =>
    consumeReviewTarget()
  );

  useEffect(
    () =>
      subscribeToReviewTarget((target) => {
        consumeReviewTarget(); // taken; it must not fire again on remount
        setPendingTarget(target);
      }),
    []
  );

  /**
   * THE SHOWS SCREEN (ShowsHome.tsx) is what Loro opens on: not in the
   * walkthrough, which needs its reels, and not over a review someone asked
   * for. Up again from the Home tab, the pill and "Not now".
   */
  const [homeOpen, setHomeOpen] = useState(() => showChips && !walkthrough && pendingTarget === null);
  /** The feed is on screen: the visible tab, with no shows screen over it. */
  const live = active && !homeOpen;
  /** The part or episode that just ended: its card is up. */
  const [ended, setEnded] = useState<EmbedVideo | null>(null);
  const openHome = useCallback(() => {
    setEnded(null);
    setHomeOpen(true);
  }, []);
  useEffect(() => (showChips ? subscribeToHomeTab(openHome) : undefined), [showChips, openHome]);
  useEffect(() => {
    if (showChips && active && homeOpen) track('home_shown');
  }, [showChips, active, homeOpen]);
  /**
   * HOME STAYS UP UNTIL THE NEW SHELF IS THERE. A shelf's list arrives a render
   * after it is asked for, and closing Home at the tap put the old shelf's reel
   * on screen for that render: it was marked watched, logged as a video, and
   * the player began to load it (every 2.1.0 session, found 2027-01-01).
   */
  const leavingForRef = useRef<string | null>(null);
  useEffect(() => {
    if (leavingForRef.current !== collection) return;
    leavingForRef.current = null;
    setHomeOpen(false);
  }, [collection]);
  useEffect(() => {
    if (showChips) noteFeedStage(homeOpen ? 'home' : ended ? 'ended' : 'video');
  }, [showChips, homeOpen, ended]);
  /** This video's blanks, for that card. Starts over with each video. */
  const scoreRef = useRef<EpisodeScore & { id: string | null }>({ id: null, right: 0, asked: 0 });

  /**
   * THE LANDING, once it has been acted on — the word this feed was pointed
   * at and where it is spoken. It outlives the jump because two things need it
   * afterwards: the player opens the video a beat before that second, and the
   * blank plan is told to put that word first (RecallHost focusWord). Both
   * stop applying the moment the user swipes to another video, which is what
   * comparing against the active slide's id does for free.
   */
  const [landing, setLanding] = useState<ReviewTarget | null>(null);

  useEffect(() => {
    if (!pendingTarget || !active || pageHeight <= 0 || videos.length === 0) return;
    const index = videos.findIndex((v) => v.id === pendingTarget.videoId);
    if (index < 0) {
      // On another shelf: go there first. The target stays parked, and this
      // runs again when that shelf's list arrives.
      const there = sourceVideos().find((v) => v.id === pendingTarget.videoId);
      if (there && collectionOf(there) !== collection) {
        onSwitchShelf(collectionOf(there), there.id);
        return;
      }
    }
    setPendingTarget(null);
    if (index < 0) {
      // Not in this feed (denied, pruned, or a starter word with no clip).
      // Switching tabs is all that was promised.
      feedLog(`review target "${pendingTarget.word}": ${pendingTarget.videoId} not in feed`);
      return;
    }
    feedLog(
      `review target "${pendingTarget.word}" -> index ${index} ` +
        `@${pendingTarget.startsAt.toFixed(1)}s`
    );
    setHomeOpen(false);
    setEnded(null);
    // Recorded even when the slide is already the right one: the seek and the
    // blank plan still have work to do.
    setLanding(pendingTarget);
    // Remounted even when the index is already right. The re-cut usually puts
    // the target at 0, and a user still on their first video IS at 0: skipping
    // the remount there left the old list to keep its old video in view
    // (FlashList's maintainVisibleContentPosition), which dragged the feed
    // back to it and off the word (Radek on device, 2026-12-28).
    mountIndexRef.current = index;
    jumpTargetRef.current = index;
    setActiveIndex(index);
    setListGeneration((generation) => generation + 1);
  }, [pendingTarget, active, pageHeight, videos, collection, onSwitchShelf]);

  /**
   * THE JUMP'S GUARD RAIL. A mounting list reports viewability as it settles,
   * and one stray "item 0 is visible" arriving after the jump would put the
   * active index straight back where it came from — the jump undone by the
   * list's own housekeeping, which looks exactly like the jump never happening.
   *
   * So while a jump is outstanding, only a report that AGREES with it counts.
   * The latch clears on that agreement, and on the first drag either way: a
   * feed whose active slide had stopped tracking the user's swipes would be a
   * far worse failure than landing on the wrong video.
   */
  const applyViewableIndex = (index: number) => {
    if (jumpTargetRef.current !== null) {
      if (index !== jumpTargetRef.current) return;
      jumpTargetRef.current = null;
    }
    setActiveIndex(index);
  };
  const onViewableItemsChanged = useStableViewability(applyViewableIndex);

  /**
   * START THE NEXT VIDEO WHEN THE FINGER LIFTS, NOT WHEN THE LIST SETTLES.
   * The black between slides is YouTube's loader (300-800ms cold), and it
   * used to start late: viewability crosses 60% partway through the snap,
   * then the whole feed re-renders on activeIndex, and only after that
   * commit does PlayerDriver send the load. iOS hands onScrollEndDrag the
   * page the list will land on, so the load can go out before the snap
   * animation and before any render — YouTube gets that time back.
   *
   * PlayerDriver still runs on the new activeIndex and its loadAndPlay is a
   * no-op for the id already requested (requestedIdRef). The cases where
   * PlayerDriver would pass a START — a review landing, the walkthrough's
   * offset — are left to it, or the video would load twice. Android gives no
   * targetContentOffset and keeps the old path.
   */
  const liftAtRef = useRef<number | null>(null);
  const loadOnLift = (target: { x: number; y: number } | undefined) => {
    if (!LOAD_ON_LIFT || !target || pageHeight <= 0 || !active || walkthrough) return;
    const index = Math.round(target.y / pageHeight);
    if (index === activeIndex) return; // snapping back to the same slide
    const next = videos[index];
    if (!next || (landing && landing.videoId === next.id)) return;
    liftAtRef.current = Date.now();
    feedLog(`swipe: lift → load ${next.youtubeId} (slide ${index})`);
    api.loadAndPlay(next.youtubeId);
  };

  const swipe = useSwipeLifecycle(setDragging);

  const activeVideo = videos[activeIndex] ?? null;
  /**
   * WHERE THIS EPISODE OPENS — read once per episode, not per render: the
   * tracker rewrites the record every few seconds, and PlayerDriver reloads
   * whenever its start changes, so a live read here would reload the video
   * under the user every five seconds.
   */
  const activeVideoKey = activeVideo?.id ?? null;
  const resumeAt = useMemo(() => {
    if (!episodes || !activeVideo) return 0;
    const at = resumeSecondsFor(activeVideo);
    if (at > 0) feedLog(`episodes: "${activeVideo.title ?? activeVideo.id}" resumes at ${at}s`);
    return at;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodes, activeVideoKey]);

  /**
   * The review session's boundary: a swipe past the last lifted video ends
   * it (reviewSession.noteReviewSlide), and the card goes up right here —
   * the player is starting a video with none of the user's words in it,
   * so pausing it under the card costs nothing.
   */
  const activeVideoId = activeVideo?.id ?? null;
  if (scoreRef.current.id !== activeVideoId) scoreRef.current = { id: activeVideoId, right: 0, asked: 0 };
  /**
   * The tour's say over this video's gaps (FeedWalkthrough.oneBlueGap and
   * onlyLandingWord), decided when it takes the screen and kept until it leaves. A cap that lifted
   * mid-video (Skip tour, the tour ending) would replan it, and a new plan
   * holds at once on every gap the clock has already passed.
   */
  const gapsRef = useRef<{ id: string | null; oneBlue: boolean; onlyWord: boolean }>({
    id: null,
    oneBlue: false,
    onlyWord: false,
  });
  if (gapsRef.current.id !== activeVideoId) {
    gapsRef.current = {
      id: activeVideoId,
      oneBlue: walkthrough?.oneBlueGap ?? false,
      onlyWord: walkthrough?.onlyLandingWord ?? false,
    };
  }
  useEffect(() => {
    if (activeVideoId === null) return;
    const end = noteReviewSlide(activeVideoId);
    if (end) raiseReviewEnd(end);
  }, [activeVideoId]);

  /**
   * Tell the script where we are. An effect rather than a call inside
   * applyViewableIndex, so it also fires for the FIRST slide — which is never
   * "changed to" and is exactly the one the walkthrough opens on.
   */
  const onSlideChange = walkthrough?.onSlideChange;
  useEffect(() => {
    onSlideChange?.(activeIndex, videos.length);
  }, [onSlideChange, activeIndex, videos.length]);

  /**
   * "They pulled past the last one." Fired at most once per visit to the end —
   * iOS bounces, so a single flick produces a run of frames beyond the content,
   * and an unlatched handler would raise the outro modal several times.
   */
  const pastEndRef = useRef(false);
  const onPastEnd = walkthrough?.onPastEnd;

  /**
   * The list itself, so the script's button can move it.
   *
   * scrollToIndex rather than the review jump's remount-at-index trick: that
   * one exists because a jump from ANOTHER TAB has no geometry to scroll
   * against, which is not this case — the list is on screen and measured, and
   * remounting it here would rebuild every cell and restart the player for
   * what the user experiences as a swipe.
   */
  const listRef = useRef<FlashListRef<EmbedVideo>>(null);
  const registerControls = walkthrough?.registerControls;
  useEffect(() => {
    if (!registerControls) return;
    registerControls({
      scrollToIndex: (index: number) => {
        const clamped = Math.min(Math.max(index, 0), videos.length - 1);
        listRef.current?.scrollToIndex({ index: clamped, animated: true });
        // The viewability callback will confirm it, but setting it here means
        // the script's own state moves on the press rather than a frame later.
        applyViewableIndex(clamped);
      },
    });
    return () => registerControls(null);
  }, [registerControls, videos.length]);
  // Written during render on purpose — see mountIndexRef. Any mount from here
  // on, jump or otherwise, starts on the slide the user is actually on.
  mountIndexRef.current = activeIndex;

  /**
   * Publish the player's geometry and visibility upward. PlayerHost now wraps
   * the whole app, so the box travels through context instead of a prop — see
   * usePlayerBox.
   *
   * Four things can hide the player, and all four live here because all four
   * are facts about the feed:
   *   !box          nothing has measured the player area yet
   *   !active       the feed is not the visible tab — the WebView is absolutely
   *                 positioned over the window and would otherwise float over
   *                 Vocab and Progress
   *   dragging      a finger is down; the player does not follow the scroll, so
   *                 leaving it visible parks the outgoing video over the
   *                 incoming slide. The poster underneath covers the gap.
   * And the LIFT: while the answer bar sits over the player area (keyboard
   * up), the layer slides up by the overlap between the box's bottom edge
   * and the bar's top edge, plus a small gap — which is what keeps "nothing
   * is drawn over the player" true with a keyboard up, without hiding the
   * frame. Zero when nothing is covered or the box is not measured.
   */
  const setPlayerBox = usePlayerBox();

  const lift = useMemo(() => {
    if (!box || playerCovered <= 0 || windowHeight <= 0) return 0;
    const barTop = windowHeight - playerCovered;
    return Math.max(0, box.top + box.height + PLAYER_LIFT_GAP - barTop);
  }, [box, playerCovered, windowHeight]);
  /**
   * THE POSTER COVERS YOUTUBE'S LOADER. Measured 2026-10-20: the slide
   * settles ~320ms after the finger lifts, YouTube reaches PLAYING 800-1100ms
   * after the load — so a player shown on settle showed 0.5-0.8s of the
   * iframe's black. The player now stays hidden until THIS video has played
   * once (later pauses — a blank's hold, a tap — keep it shown), or until
   * REVEAL_CAP_MS after settling, so a refused autoplay still surfaces the
   * player instead of a poster that looks frozen forever.
   */
  const playerStatus = usePlayerStatus();
  const loadedId = playerStatus.loadedVideoId;
  const [revealedFor, setRevealedFor] = useState<string | null>(null);
  useEffect(() => {
    if (playerStatus.playing && loadedId) setRevealedFor(loadedId);
  }, [playerStatus.playing, loadedId]);
  useEffect(() => {
    if (!POSTER_UNTIL_PLAYING || dragging || !loadedId || revealedFor === loadedId) return;
    const cap = setTimeout(() => {
      feedLog(`swipe: ${loadedId} not PLAYING ${REVEAL_CAP_MS}ms after settle — showing the player anyway`);
      setRevealedFor(loadedId);
    }, REVEAL_CAP_MS);
    return () => clearTimeout(cap);
  }, [dragging, loadedId, revealedFor]);
  const revealed = !POSTER_UNTIL_PLAYING || !loadedId || revealedFor === loadedId;

  useEffect(() => {
    setPlayerBox({
      top: box?.top ?? 0,
      left: box?.left ?? 0,
      width: box?.width ?? 0,
      height: box?.height ?? 0,
      visible: Boolean(box) && live && !ended && !dragging && !promptObscured && revealed,
      lift,
    });
  }, [box, live, ended, dragging, promptObscured, revealed, lift, setPlayerBox]);

  /**
   * PAUSE ON BLUR, AND STAY PAUSED ON RETURN.
   *
   * Leaving the tab must not leave audio playing under Vocab. Coming back
   * deliberately does NOT auto-resume: the player keeps its position and waits
   * for a tap, because a video that starts talking the moment a tab appears is
   * worse than one extra tap. PlayerDriver cannot undo this — its loadAndPlay
   * early-returns on an unchanged id (requestedIdRef), so returning to the same
   * slide issues no play.
   */
  const api = usePlayerApi();
  useEffect(() => {
    if (!live) api.pause();
  }, [live, api]);

  /** Every show's videos, for the shows screen and for what plays next. */
  const shows = useMemo(() => sourceVideos().filter((v) => isEpisodes(collectionOf(v))), []);
  /** Something has played since launch: the shows screen can be closed. */
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (playerStatus.playing) setStarted(true);
  }, [playerStatus.playing]);

  /** From the shows screen or the end card: this video, on its own shelf. */
  const playShow = (video: EmbedVideo, from: OpenedFrom) => {
    setEnded(null);
    const shelf = collectionOf(video);
    track('show_opened', { videoId: video.id, show: shelf, from });
    if (shelf !== collection) {
      askedRef.current = video.id;
      leavingForRef.current = shelf;
      onSwitchShelf(shelf, null);
      return;
    }
    setHomeOpen(false);
    const index = videos.findIndex((v) => v.id === video.id);
    if (index < 0) return;
    if (index !== activeIndex) {
      mountIndexRef.current = index;
      jumpTargetRef.current = index;
      setActiveIndex(index);
      setListGeneration((g) => g + 1);
    } else if (started) {
      // The one already here: from its start if it was watched, else on.
      if (resumeSecondsFor(video) > 0) api.play();
      else api.loadAndPlay(video.youtubeId, video.clip?.start ?? 0);
    }
  };
  const playReels = () => {
    track('show_opened', { show: REELS, from: 'shelf' });
    if (collection !== REELS) {
      leavingForRef.current = REELS;
      onSwitchShelf(REELS, null);
      return;
    }
    if (started) api.play();
    setHomeOpen(false);
  };
  const upNext = ended ? nextOnShelf(shows.filter((v) => collectionOf(v) === collectionOf(ended)), ended.id) : null;
  const handleEnd = (video: EmbedVideo) => {
    setEnded(video);
    const { right, asked } = scoreRef.current;
    track('episode_finished', { videoId: video.id, part: video.clip?.part ?? null, of: video.clip?.of ?? null, right, asked });
  };
  // THE FEED CAN LEAVE WITH THE PLAYER UP. PlayerHost outlives this screen, so
  // when the paywall takes the feed's place (signed out, subscription over)
  // the last video stayed drawn on top of it (Radek on device, 2026-12-28).
  useEffect(
    () => () => {
      api.pause();
      setPlayerBox({ top: 0, left: 0, width: 0, height: 0, visible: false });
    },
    [api, setPlayerBox]
  );

  return (
    <>
      {/* CHECKPOINT F. Wraps the list because every slide's Karaoke reads the
          plan. It only ever sees the ACTIVE video — there is one session, not
          one per slide. `active` disarms the HOLD off-tab: without it the frame
          callback would keep firing pause/seek at a hidden player and could
          engage a hold on a screen the user cannot see. It deliberately does
          NOT hide the video from the host: nulling it used to throw the plan
          away on every tab switch and rebuild it on the way back, which is
          work nobody asked for — see RecallHost's `planned` vs `armed`. */}
      <RecallHost
        video={activeVideo}
        active={live}
        language={language}
        // The script's word wins when there is one. Otherwise a landing's,
        // the tour's "your word is back" included (tour/tourReturn.ts).
        focusWord={
          walkthrough?.focusWord ??
          (landing && activeVideo && landing.videoId === activeVideo.id ? landing.word : null)
        }
        focusCueIndex={walkthrough?.focusCueIndex}
        // A resumed episode: no blank before the landing second.
        startAtS={episodes ? resumeAt : 0}
        recallBlanks={walkthrough?.recallBlanks ?? true}
        // Per-clip during the guided run, core's own rules everywhere else.
        levelBlanks={walkthrough ? (walkthrough.levelBlanks ?? false) : true}
        maxLevelBlanks={walkthrough?.maxLevelBlanks ?? (gapsRef.current.oneBlue ? 1 : undefined)}
        onlyFocusWord={gapsRef.current.onlyWord}
        minLevelBlankAtS={walkthrough?.minLevelBlankAtS}
        revealBlanksUntilHeld={walkthrough?.revealBlanksUntilHeld ?? false}
        scriptedLevelBlankCue={walkthrough?.scriptedLevelBlank?.cueIndex}
        scriptedLevelBlankText={walkthrough?.scriptedLevelBlank?.text}
        onBlankResolved={(kind, cueIndex, correct) => {
          scoreRef.current.asked += 1;
          if (correct) scoreRef.current.right += 1;
          walkthrough?.onBlankResolved?.(kind, cueIndex, correct);
        }}
        // The guided run raises no asks of its own. See RecallHost's `quiet`.
        quiet={Boolean(walkthrough)}
        onYieldPlayer={setPlayerCovered}
        resetKey={refreshKey}
        suspended={refreshing}
      >
        <View
          style={styles.root}
          // Zero means "this tab is hidden", not "the page has no height" —
          // see onAreaLayout. Accepting it unmounted the whole FlashList
          // (`pageHeight > 0` below) on every switch away from the feed, and
          // rebuilt it, cells and all, on every switch back.
          onLayout={(event) => {
            const { height } = event.nativeEvent.layout;
            if (height > 0) setPageHeight(height);
            else noteHiddenLayout();
          }}
        >
          {showChips && (
            <CollectionPill
              selected={collection}
              detail={
                !episodes || !activeVideo
                  ? undefined
                  : activeVideo.clip
                    ? `${activeVideo.clip.part} of ${activeVideo.clip.of}`
                    : `${activeIndex + 1}/${videos.length}`
              }
              topInset={insets.top}
              onPress={openHome}
              onRefresh={onRefresh ? () => onRefresh('button', activeVideoId) : undefined}
              refreshing={refreshing}
              today={today}
            />
          )}
          {pageHeight > 0 && (
            <FlashList
              ref={listRef}
              // The review jump's mechanism: a new key means a new list, and a
              // new list starts at initialScrollIndex. Nothing else changes it.
              key={listGeneration}
              // Clamped: a catalog refresh can drop videos out from under a
              // remembered index, and an out-of-range start is not worth a
              // crash on the one screen the app opens on.
              initialScrollIndex={Math.min(
                mountIndexRef.current,
                Math.max(0, videos.length - 1)
              )}
              data={videos}
              keyExtractor={(video) => video.id}
              extraData={activeIndex}
              // Episodes are chosen from the menu, not swiped to (Radek:
              // "it doesn't make sense the scrolling here").
              scrollEnabled={!episodes}
              renderItem={({ item, index }) => (
                <Slide
                  video={item}
                  height={pageHeight}
                  // Slide-active AND tab-active. Gating here is what stops the
                  // karaoke frame callback, the sound/speed controls and the
                  // video tap handler from running for a feed nobody is looking
                  // at.
                  isActive={live && index === activeIndex}
                  box={box}
                  episodes={episodes}
                  topStrip={insets.top + (showChips ? CHIP_ROW_H : 0)}
                  language={language}
                  // ACTIVE SLIDE ONLY. FlashList recycles cells, and a ring
                  // drawn on a background slide would be waiting on a screen
                  // the user has already left.
                  spotlight={
                    active && index === activeIndex
                      ? (walkthrough?.spotlight ?? null)
                      : null
                  }
                  onWordTap={handleWordTap}
                  // Every slide has the same shape, and a show opens in the
                  // middle of its list, where slide 0 never exists to measure.
                  onAreaLayout={onAreaLayout}
                />
              )}
              pagingEnabled
              showsVerticalScrollIndicator={false}
              // R4. The default is 'never', which spends the first tap on
              // dismissing the keyboard and never delivers it — so with a
              // recall keyboard up, tapping a word to save it would silently
              // need two taps. 'handled' delivers the tap AND keeps the
              // keyboard, letting the child decide.
              keyboardShouldPersistTaps="handled"
              // The web's IntersectionObserver at 0.6, expressed for a list.
              viewabilityConfig={VIEWABILITY_CONFIG}
              onViewableItemsChanged={onViewableItemsChanged}
              // FOUR HANDLERS, NOT THREE — see useSwipeLifecycle. The old
              // trio cleared `dragging` on onScrollEndDrag, which is the
              // moment the FINGER lifts, not the moment the swipe ends.
              onScroll={
                onPastEnd
                  ? (event) => {
                      const { contentOffset, contentSize, layoutMeasurement } =
                        event.nativeEvent;
                      const past =
                        contentOffset.y >
                        contentSize.height - layoutMeasurement.height + PAST_END_SLOP;
                      if (past && !pastEndRef.current) {
                        pastEndRef.current = true;
                        onPastEnd();
                      } else if (!past && contentOffset.y < contentSize.height - layoutMeasurement.height) {
                        // Re-armed only after they come back off the end, so a
                        // dismissed modal can be raised again by pulling again.
                        pastEndRef.current = false;
                      }
                    }
                  : undefined
              }
              scrollEventThrottle={32}
              onScrollBeginDrag={() => {
                jumpTargetRef.current = null;
                swipe.onBeginDrag();
              }}
              onScrollEndDrag={(event) => {
                swipe.onEndDrag();
                loadOnLift(event.nativeEvent.targetContentOffset);
              }}
              onMomentumScrollBegin={swipe.onMomentumBegin}
              onMomentumScrollEnd={() => {
                swipe.onSettled();
                if (liftAtRef.current !== null) {
                  feedLog(`swipe: settled ${Date.now() - liftAtRef.current}ms after lift`);
                  liftAtRef.current = null;
                }
              }}
            />
          )}

          <PlayerDriver
            video={activeVideo}
            landing={landing}
            waiting={pendingTarget !== null || homeOpen}
            startSeconds={walkthrough?.startSeconds ?? (resumeAt > 0 ? resumeAt : null)}
          />
          {activeVideo && <WatchTime videoId={activeVideo.id} youtubeId={activeVideo.youtubeId} active={live} />}
          {episodes && (
            <>
              <EpisodeProgressTracker shelf={collection} video={activeVideo} active={live} />
              <EpisodeEndWatcher video={activeVideo} active={live && !ended} onEnd={handleEnd} />
            </>
          )}
          <WordSheet
            data={sheet}
            language={language}
            bandTop={bandTop}
            onSaved={onWordSaved ? handleSheetSaved : undefined}
            onClose={() => setSheet(null)}
          />
          {/* Hoisted out of the list for the same reason WordSheet is, plus
              two of its own — see the header note in RecallBar.tsx. */}
          <RecallBar />
          {/* The guided run's floating coach marks, anchored at the measured
              bandTop so they can never touch the frame. Above RecallBar in
              paint order but pointer-transparent, so nothing changes for the
              answer flow; it also yields to a held blank on its own. */}
          {walkthrough && (
            <CoachLayer
              coach={walkthrough.coach ?? null}
              hint={walkthrough.hint ?? false}
              hintText={walkthrough.hintText ?? ''}
              hintEmphatic={walkthrough.hintEmphatic ?? false}
              top={bandTop}
              anchor={walkthrough.coachAnchor ?? 'top'}
            />
          )}
          {ended && (
            <EpisodeEndCard
              video={ended}
              next={upNext}
              score={scoreRef.current}
              onContinue={() => upNext && playShow(upNext, 'next')}
              onLater={openHome}
            />
          )}
          {homeOpen && (
            <ShowsHome
              shows={shows}
              topInset={insets.top}
              onPlay={playShow}
              onReels={playReels}
            />
          )}
          {/* NEITHER CARD EXISTS DURING THE GUIDED RUN.
              RecallHost's `quiet` already stops them being raised, and that is
              the guard that matters — it is the one that keeps their budgets
              unspent. This is the second lock on the same door: these two are
              the only things in the feed that can cover the demonstration, and
              a subscription that outlived its raise (both are module-level
              listener sets) would put a modal about accounts on the screen
              before the paywall. Not rendering them cannot be defeated. */}
          {!walkthrough && (
            <>
              {/* A trip milestone (tripMoments.ts): a small Loro rising from
                  the Words tab at the bottom of the feed, the video playing on
                  above. A word earned (wordLearned.ts) shows in the line (gold
                  reveal) and the top strip instead since 2026-11-03 (the
                  bubble covered the subtitles). Before the cards in paint order, so any card
                  raised at the same moment covers it. */}
              <LearnedToast
                active={active}
                onObscurePlayer={setPromptObscured}
                onGoToWords={onGoToWords}
                fromTab
              />
              {/* Raised by RecallHost after the first correct answer's
                  celebration, and silent every other time. Last child so it
                  covers the band and the answer bar as well as the slide. */}
              <NotificationPrompt onObscurePlayer={setPromptObscured} />
              {/* Once, right after a purchase: the reminder ask with their own
                  pace and a time to pick (ReminderAsk.tsx / reminderAskBus.ts). */}
              <ReminderAsk onObscurePlayer={setPromptObscured} resume={live} />
              {/* "How's Loro so far?", once, on the first day (feedbackBus.ts).
                  Waits while another card holds the screen, the feed is not
                  the visible tab, or the pacer has no slot (cardPacer.ts),
                  then shows on its own. */}
              <FeedbackCard
                kind="day0"
                blocked={!live || ended !== null || promptObscured || !feedbackSlot}
                pausePlayer
                onObscurePlayer={setPromptObscured}
              />
              {/* Once, after the third saved word: the lock screen widget,
                  with the word just saved in it (WidgetOffer.tsx). */}
              <WidgetOffer onObscurePlayer={setPromptObscured} />
              {/* Raised by RecallHost after the celebration for the grade that
                  emptied the due queue — and it wins that moment over the
                  notification explainer (see RecallHost's priority note). Same
                  obscure contract, same layering reason. */}
              <SessionSavePrompt onObscurePlayer={setPromptObscured} />
              {/* The review session's end (reviewSession.ts). The day's goal
                  no longer has a card: it plays in the goal dots in the top
                  strip (CollectionChips DayDots). Raised by RecallHost after
                  the celebration, ahead of both asks above. Same obscure
                  contract, same layering reason. */}
              <DayDoneCard
                onObscurePlayer={setPromptObscured}
                onGoToProgress={onGoToProgress}
              />
              {/* The ladder climbed — rarest of the cards, raised first. */}
              <LevelUpCard
                onObscurePlayer={setPromptObscured}
                onGoToProgress={onGoToProgress}
              />
            </>
          )}
        </View>
      </RecallHost>
    </>
  );
}

/**
 * Bridges the held-blank fact into the walkthrough overlay. A separate leaf so
 * the GradingContext read re-renders this and WalkthroughCoach, never FeedBody
 * — the same isolation discipline as AnswerLayer in RecallHost.
 */
function CoachLayer({
  coach,
  hint,
  hintText,
  hintEmphatic,
  top,
  anchor,
}: {
  coach: CoachCardContent | null;
  hint: boolean;
  hintText: string;
  hintEmphatic: boolean;
  top: number | null;
  anchor: 'top' | 'bottom';
}) {
  const held = useHeldBlank();
  return (
    <WalkthroughCoach
      coach={coach}
      hint={hint}
      hintText={hintText}
      hintEmphatic={hintEmphatic}
      held={held}
      top={top}
      anchor={anchor}
    />
  );
}

const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: VISIBLE_PERCENT } as const;

/**
 * How long to wait for momentum before deciding the swipe is over.
 *
 * A lift with no velocity — a short drag released while the list is already on
 * a page boundary — produces NO momentum callbacks at all, so there would be
 * nothing left to clear `dragging` and the player would stay hidden for good.
 * This is the escape hatch for exactly that case, and nothing else: any real
 * fling fires onMomentumScrollBegin within a frame or two and cancels it.
 *
 * 150ms is chosen to be comfortably longer than that couple of frames and
 * still short enough that the poster does not visibly linger when it fires.
 */
const NO_MOMENTUM_MS = 150;

/** Start the next video on finger lift (see loadOnLift). False = the old
    settle-time path, for comparing the two on device. */
const LOAD_ON_LIFT = true;

/** The sound pill's height — also the band top row's floor (see bandTop). */
const SOUND_PILL_H = 30;

/** Keep the poster up until the new video plays (see `revealed`). False =
    show the player on settle, over YouTube's loader. */
const POSTER_UNTIL_PLAYING = true;
/** The longest the poster holds after settling before the player shows anyway. */
const REVEAL_CAP_MS = 1000;

/**
 * IS A SWIPE IN FLIGHT? The player is hidden for as long as the answer is yes.
 *
 * WHY THIS IS NOT JUST setDragging ON TWO CALLBACKS. The player layer is
 * absolutely positioned over a MEASURED box and does not scroll with the list
 * (PlayerHost: one WebView, never re-parented). So anything visible while the
 * list is moving is parked at a fixed screen position while its own slide
 * travels out from under it. Hiding it and letting each slide's poster carry
 * the frame is the whole transition design.
 *
 * The bug that made swipes look janky was in when that hiding STOPPED.
 * `onScrollEndDrag` fires when the finger lifts — but with pagingEnabled the
 * list then runs a snap animation, and clearing there brought the player back
 * DURING it: the outgoing video faded in at its fixed box, over a half-scrolled
 * pair of slides, and stayed until viewability crossed 60% and the new video
 * finished booting. That is the "it stays there" — a stale frame, pinned, over
 * moving content.
 *
 * So the finger lifting no longer ends the swipe; the list coming to rest
 * does. onMomentumScrollBegin also RAISES the flag rather than only clearing
 * it, so a fling chained onto a settling list cannot leave it down.
 */
function useSwipeLifecycle(setDragging: (dragging: boolean) => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelFallback = useCallback(() => {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
  }, []);

  // The timer outlives a tab switch otherwise, and would clear `dragging` for
  // a feed that has since been swiped again.
  useEffect(() => cancelFallback, [cancelFallback]);

  return useMemo(
    () => ({
      onBeginDrag: () => {
        cancelFallback();
        setDragging(true);
      },
      /** Finger up. NOT the end of the swipe — only the end of the drag. */
      onEndDrag: () => {
        cancelFallback();
        timer.current = setTimeout(() => {
          timer.current = null;
          setDragging(false);
        }, NO_MOMENTUM_MS);
      },
      /** Momentum took over, so the fallback above was wrong. Stay hidden. */
      onMomentumBegin: () => {
        cancelFallback();
        setDragging(true);
      },
      /** The list is at rest. This is the end of the swipe. */
      onSettled: () => {
        cancelFallback();
        setDragging(false);
      },
    }),
    [cancelFallback, setDragging]
  );
}

/**
 * onViewableItemsChanged must keep ONE identity for the life of the list —
 * changing it throws at runtime. The same discipline as the web's
 * onAutoMutedRef, for the same reason: a fresh callback re-subscribes and the
 * new subscription immediately reports "visible".
 */
function useStableViewability(setActiveIndex: (index: number) => void) {
  const setter = useRef(setActiveIndex);
  setter.current = setActiveIndex;
  return useRef(({ viewableItems }: { viewableItems: { index: number | null }[] }) => {
    const first = viewableItems.find((token) => token.index !== null);
    if (first?.index != null) setter.current(first.index);
  }).current;
}

/**
 * Points the persistent player at the active slide's video. Renders nothing —
 * it is the analogue of the web slide's "drive the one shared player" effect,
 * lifted out of the slide because on RN the player is not inside the list.
 *
 * A LANDING ALSO SAYS *WHEN*. "Review this word" used to drop the user at the
 * top of a video and leave them to sit through it — the word they asked for
 * arriving a minute later, behind everybody else's. The lead-in belongs to the
 * LOAD rather than to a seek after it: loadVideoById takes a start time, so
 * the video opens on the word instead of playing its first seconds and then
 * jumping. Applied ONCE per landing (appliedRef): returning to this slide
 * later is an ordinary watch, and should start where an ordinary watch starts.
 */
function PlayerDriver({
  video,
  landing,
  waiting,
  startSeconds,
}: {
  video: EmbedVideo | null;
  landing: ReviewTarget | null;
  /** A landing is on its way. The re-cut feed shows its video a commit before
      the landing names the second; loading then meant loading twice, and the
      second load cut off the first one's play (2026-12-28, on device). */
  waiting: boolean;
  /** Open the clip here instead of at 0. Null in the real feed. */
  startSeconds?: number | null;
}) {
  const api = usePlayerApi();
  const status = usePlayerStatus();
  const { anchorTime, isPlaying } = usePlayerClock();
  const appliedRef = useRef<ReviewTarget | null>(null);
  const loadedRef = useRef(status.loadedVideoId);
  loadedRef.current = status.loadedVideoId;
  const droveRef = useRef<{
    video: EmbedVideo;
    landing: ReviewTarget | null;
    startSeconds: number | null | undefined;
  } | null>(null);

  // Dev only: the dev menu's "play this id" — see platform/devMenu.ts.
  useEffect(() => {
    if (!__DEV__) return;
    return subscribeDevVideo((id) => api.loadAndPlay(id, 0));
  }, [api]);

  useEffect(() => {
    if (!video || !status.ready || waiting) return;
    // A landing that came to nothing (its video is not in this feed) only
    // flipped `waiting`: whatever is on screen plays on.
    const last = droveRef.current;
    if (last && last.video === video && last.landing === landing && last.startSeconds === startSeconds) return;
    droveRef.current = { video, landing, startSeconds };
    const opening =
      landing && landing.videoId === video.id && appliedRef.current !== landing
        ? landing
        : null;
    if (opening) appliedRef.current = opening;
    // A review target wins: it is a specific word the user asked to see, while
    // the walkthrough's offset is only a nicety about pacing.
    const from = opening
      ? reviewOpensAt(opening.startsAt)
      : startSeconds != null && startSeconds > 0
        ? startSeconds
        : // A part opens at its own start, zero included: the player may be
          // holding another part of the same video.
          video.clip?.start;
    // The next part of the video already here: a seek, not a reload, so the
    // story goes on without YouTube's loader in the middle of it.
    if (video.clip && from !== undefined && loadedRef.current === video.youtubeId && Math.abs(anchorTime.value - from) < CLIP_SEAM_S) {
      api.seek(from);
      api.play();
    } else {
      api.loadAndPlay(video.youtubeId, from);
    }

    /**
     * A LANDING MUST NOT STRAND A PAUSED PLAYER (2026-09-01, on device: the
     * review CTA "throws me on the start of the video, and the video is
     * stopped"). The load above carries andPlay, but a review landing is the
     * one load that fires straight out of a tab transition — the WebView is
     * mid-fade from hidden, the clock has just been re-seeded, and any state
     * the feed was left in (an engaged hold, a settling pause) can race the
     * boot. An ordinary swipe that loses its play shows a poster the user
     * immediately taps; a landing that loses its play is a frozen frame that
     * reads as the button having done nothing.
     *
     * So the landing VERIFIES. If, a beat after the load, the player still
     * reports paused AND the clock never left the seeded start, the play was
     * lost — not paused by a person, not held by a blank (both move or hold
     * the clock PAST the seed by engaging after playback) — and one play is
     * re-asserted. One, deliberately: a second failure means the engine is
     * refusing, and a loop of retries against a refusal is how autoplay
     * fights users. The log states which way it went, because this fires on
     * a path three device reports have already crossed.
     */
    if (!opening) return;
    const seededAt = reviewOpensAt(opening.startsAt);
    const verify = setTimeout(() => {
      const t = anchorTime.value;
      const stalled = !isPlaying.value && Math.abs(t - seededAt) < 0.25;
      if (stalled) {
        feedLog(
          `review landing "${opening.word}" STALLED at ${t.toFixed(2)}s ` +
            `(seeded ${seededAt.toFixed(2)}s, never played) — re-asserting play`
        );
        api.play();
      } else {
        feedLog(
          `review landing "${opening.word}" ok — ` +
            `${isPlaying.value ? 'playing' : 'held'} at ${t.toFixed(2)}s`
        );
      }
    }, LANDING_VERIFY_MS);
    return () => clearTimeout(verify);
  }, [video, status.ready, api, landing, waiting, startSeconds, anchorTime, isPlaying]);

  return null;
}

/**
 * Long enough for the load's boot to reach PLAYING over the bridge (§5e
 * measured play latency at 316-825ms), short enough that a genuinely lost
 * play recovers before the frozen frame reads as a dead end.
 */
const LANDING_VERIFY_MS = 1400;

/** This close to a part's start, the player is at the seam between two parts. */
const CLIP_SEAM_S = 5;

/**
 * MEMOISED, AND EVERY PROP IT TAKES IS STABLE SO THAT MEANS SOMETHING.
 *
 * FlashList rebuilds its renderItem closure on every render of the list's
 * owner, so a tab switch re-rendered every mounted cell — each one a poster,
 * an attribution line, a band and a full karaoke track. Only `isActive` truly
 * changes on a switch, and only for one cell; with the callbacks hoisted
 * (handleWordTap, onAreaLayout) and `box` memoised, that is now the only cell
 * React touches.
 */
const Slide = memo(function Slide({
  video,
  height,
  isActive,
  box,
  episodes,
  topStrip,
  language,
  spotlight,
  onWordTap,
  onAreaLayout,
}: {
  video: EmbedVideo;
  height: number;
  isActive: boolean;
  box: Omit<PlayerBox, 'visible'> | null;
  /** Landscape 16:9 at the top, the band taking the rest — an episode shelf. */
  episodes: boolean;
  /** The status bar plus the chip row when it is shown — the spacer above
      the player area. Must match what the chips actually occupy. */
  topStrip: number;
  language: string;
  /** The walkthrough's ring, or null in the real feed. See Karaoke.spotlight. */
  spotlight?: { cueIndex: number; surface: string } | null;
  /** Takes the video so the feed can hold ONE handler for every slide. */
  onWordTap: (video: EmbedVideo, word: Word, cueIndex: number) => void;
  onAreaLayout?: (event: LayoutChangeEvent) => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  /** Zero when there is no tab bar below the slide — see the band's padding. */
  const tabBarHeight = useTabBarHeight();
  const api = usePlayerApi();
  const status = usePlayerStatus();

  /**
   * Does the shared player currently hold THIS slide's video?
   *
   * The web's `ownsMedia`. It is what stops the outgoing video's clock from
   * driving the incoming slide's word highlighting during a swap — without it,
   * a background slide reads a clock that belongs to someone else's video.
   */
  const ownsMedia = status.loadedVideoId === video.youtubeId;

  /**
   * Watch tracking, feeding Progress's video counts and the feed-order
   * planner's unseen-first rule. The web does exactly this on slide activation
   * (Feed.tsx:558-560). `isActive` already means slide-active AND tab-active,
   * so a video is never marked watched because it happened to be the active
   * slide of a feed nobody was looking at.
   */
  useEffect(() => {
    if (!isActive) return;
    storage.markWatched(video.id);
    /**
     * The same moment, reported outward.
     *
     * DELIBERATELY THE SAME DEFINITION OF "WATCHED" AS markWatched — the slide
     * took the screen on the visible tab — rather than a stricter one based on
     * playback progress. Two reasons: the app already tells the user "videos
     * watched" on Progress using exactly this rule, so a dashboard using a
     * different one would disagree with the app in front of the person reading
     * it; and the embed player's progress is not reliable enough to key a
     * metric on. Read the number as "reached", not "finished".
     *
     * trackOnce, not track: this effect re-runs on every activation, and a
     * user swiping back to a video has not watched a second video.
     */
    trackOnce(`video:${video.id}`, 'video_watched', { videoId: video.id });
    // The card pacer counts first, so an ask raised by this video sees it
    // (cardPacer.ts); then the day-0 "How's Loro so far?" (feedbackBus.ts).
    noteFeedVideo(video.id);
    noteVideoForFeedback(video.id);
  }, [isActive, video.id]);

  /** Stable for as long as this cell shows this video — see Karaoke's memo. */
  const tapWord = useCallback(
    (word: Word, cueIndex: number) => onWordTap(video, word, cueIndex),
    [onWordTap, video]
  );

  return (
    <View style={[styles.slide, { height }]}>
      {/* THE NOTCH, AND NOTHING ELSE. This used to reserve a further 52pt for
          a row of player diagnostics that no longer exists; the player area
          below is flex:1, so removing that reservation hands every one of
          those points to the video rather than leaving a gap. The safe-area
          inset stays: it is what keeps the frame out from under the status
          bar and the notch. */}
      <View style={{ height: topStrip }} />

      {/* THE PLAYER AREA. Holds no player — the persistent WebView positions
          itself over this box. flex:1 means the band below takes what it needs
          and this takes the remainder, so it is structurally impossible for
          Loro UI to overlap the player. That is the embed-terms constraint. */}
      {/* EPISODES: the area is exactly one 16:9 frame across the width and the
          band below takes the rest — captions for a forty-minute episode
          need the room more than the frame needs to be tall. Reels keep
          flex:1 and the band its content height. */}
      <View
        style={episodes ? { height: Math.round(windowWidth * (9 / 16)) } : styles.playerArea}
        onLayout={onAreaLayout}
      >
        {box && (
          <View
            style={[
              styles.playerBox,
              // box.top is window-space; this subtracts the spacer above to
              // land in playerArea-local coordinates. It MUST match the
              // spacer's height exactly or the poster and the tap surface
              // drift away from the WebView.
              { left: box.left, top: box.top - topStrip, width: box.width, height: box.height },
            ]}
          >
            <Image source={{ uri: video.poster }} style={styles.poster} resizeMode="cover" />
            {/* THE GESTURE SURFACE, underneath the WebView. The player layer is
                permanently pointerEvents="none", so every touch on the video
                area lands here: a swipe scrolls the list, a tap toggles
                playback through the player API — never YouTube's own handler.
                Same contract as the web's slot. */}
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => {
                if (!isActive || !ownsMedia) return;
                /**
                 * FIRST TAP IS SOUND, EVERY LATER TAP IS PLAY/PAUSE.
                 *
                 * The video autoplays muted because that is the only thing
                 * WebKit allows without a gesture, so the first touch is the
                 * first moment sound is legally available — spending it on
                 * anything else means the user watches a silent clip and has to
                 * find a control. TikTok/Reels behave this way and the web's own
                 * handleUnmuteTap has the same shape: unmute and KEEP PLAYING
                 * (it only calls play() if the element was paused), never
                 * unmute-and-pause. One tap, one effect.
                 *
                 * unmute() is issued synchronously inside this handler — the
                 * exact shape §5e card 6 measured as PASS. Do not defer it.
                 *
                 * KEEPING IT PLAYING IS THE PAGE'S JOB, and used to be tried
                 * here as `if (!status.playing) api.play()`. That guard could
                 * never fire when it mattered: status.playing is a
                 * bridge-fed React value describing the player BEFORE this
                 * command, so it cannot see a pause the unmute itself causes.
                 * The result was one tap for sound and a second tap to start
                 * the video again. page.ts reads the player's live state
                 * inside the unmute command instead — see cmd:'unmute'.
                 */
                if (status.muted) {
                  api.unmute();
                  // A real gesture, so this is a genuine user CHOICE and may be
                  // persisted (core/storage.ts setSessionUnmuted: every caller
                  // is a user gesture; an auto-mute must never write here).
                  storage.setSessionUnmuted(true);
                  // Sound has been found. Stops the prompt's pulse for the
                  // rest of the session — this is the path most users take,
                  // so missing it here would leave it pulsing forever.
                  hasUnmutedOnce = true;
                  return;
                }
                api.togglePlay();
              }}
            />
          </View>
        )}
      </View>

      {/* THE BAND. Everything Loro draws lives here, BELOW the player, never
          over it. Its height is whatever its content needs.

          THE HOME-INDICATOR INSET IS PAID BY WHOEVER TOUCHES THE SCREEN EDGE,
          AND THAT IS NO LONGER THIS. The band used to be the last thing above
          the window's bottom, so it owed insets.bottom. The tab bar (checkpoint
          G) now sits between them and already carries that inset
          (Shell.tsx: paddingBottom insets.bottom + 6), so paying it here counts
          it TWICE — ~34pt of dead space under the karaoke line on a notched
          phone, and 34pt taken off the player area, which is flex:1 and
          absorbs whatever the band leaves.

          This is the same rule RecallBar.tsx:89-95 already applies to the
          answer bar, for the same reason and against the same measurement;
          the band was simply missed when the tab bar landed. Measured, not
          assumed — see tabBar.tsx. The fallback keeps the old behaviour for
          any host without a tab bar (onboarding renders the shell-less tree),
          so the band still clears the home indicator when it IS the last thing
          on screen. */}
      <View
        style={[
          styles.band,
          episodes && styles.bandEpisodes,
          { paddingBottom: tabBarHeight > 0 ? 8 : insets.bottom + 8 },
        ]}
      >
        {/* THE SEAM ROW: the seek bar, first thing under the video. Rendered on
            every slide so the band's height never differs between cells, but
            only the active slide's is live — an inactive cell's bar is a
            resting line at zero. It reads the same clock as Karaoke and stands
            down while a blank holds the video; see SeekBar's header. */}
        <SeekBar cues={video.cues} clip={video.clip} active={isActive && ownsMedia} />
        {/* TWO EXPLICIT ROWS, replacing one wrapping row of four children.
            The old row relied on wrap to push the attribution onto line 2,
            which meant the sound pill sat wherever the level chip and speed
            control left it — mid-line, next to everything else. Naming the
            rows lets the sound prompt own the empty right end of line 1
            (marginLeft:'auto') while the attribution keeps a full-width line
            of its own. Spacing is unchanged: the old row's `gap: 8` supplied
            the vertical gap between wrapped lines, so bandAuthor carries the
            same 8 as paddingTop. */}
        <View style={styles.bandTop}>
          <View style={styles.bandTopLeft}>
            <Text style={styles.level}>{video.level}</Text>
            {isActive && <SpeedControl />}
            {isActive && <ReplayCueButton cues={video.cues} />}
          </View>
          {isActive && <SoundControl />}
        </View>
        <Karaoke
          cues={video.cues}
          language={language}
          active={isActive && ownsMedia}
          videoKey={video.id}
          spotlight={spotlight}
          onWordTap={tapWord}
        />
        {/* THE ATTRIBUTION, AT THE FOOT (2026-09-30, Radek: under the
            controls it was "really really visible"). Moved below the
            subtitles and made quiet, never hidden: CC BY and the embed terms
            need the channel, the licence and the YouTube link on screen with
            the video. Same row height as before, so the band — and with it
            the player frame — does not change size. */}
        <View style={[styles.bandAuthor, episodes && styles.bandAuthorEpisodes]}>
          <AuthorLine video={video} quiet />
        </View>
      </View>
    </View>
  );
});

/**
 * The muted/unmuted indicator, and a deliberate toggle.
 *
 * IT LIVES IN THE BAND, not over the video. Everything Loro draws stays below
 * the player — that is the embed-terms constraint the whole layout exists to
 * satisfy, so the pill goes in the band row next to the level chip rather than
 * floating over the frame the way the web's centred "Tap for sound" overlay
 * does. (That overlay is `!isEmbed` on web anyway: for embeds the web puts the
 * sound control in the ActionRail, which is checkpoint G here. When the rail
 * lands, this becomes its sound button.)
 *
 * It reads the PLAYER's state, not a local hope: `status.muted` is reported by
 * the page from isMuted(), so if an unmute is ever refused the pill keeps
 * saying "Muted" instead of claiming sound that isn't there.
 */
/**
 * Has sound been turned on at least once this session?
 *
 * Module-scoped rather than component state because SoundControl unmounts and
 * remounts on every slide change (`isActive &&`), and this must not reset with
 * it. It gates the pulse only: once the user has found sound, the prompt is a
 * reminder rather than a discovery aid, and a chip that keeps pulsing at
 * someone who already knows is just noise.
 *
 * Not persisted. A fresh launch is a fresh chance to miss the control.
 */
let hasUnmutedOnce = false;

/**
 * The sound control. IT LIVES IN THE BAND — never over the player. That is the
 * embed-terms rule the whole slide layout exists to satisfy, and it is why the
 * web puts sound in the ActionRail for embeds rather than in the centred
 * overlay it uses for its own files. This component is inside the band's top
 * row and cannot be moved over the frame under any interpretation.
 *
 * TWO STATES, AND THE PROMPT IS NOT ONE OF THEM ONCE SOUND IS ON.
 *
 *   muted    a solid mint prompt — "🔇 Tap for sound" — pulsing until the
 *            first unmute of the session. This is a call to action and is
 *            styled like one.
 *   unmuted  the prompt is GONE. What remains is a quiet 🔊 toggle, because
 *            the video tap is play/pause from here on and this becomes the
 *            only way back to muted.
 *
 * WHY THE PROMPT USED TO LINGER, since it looked like a state bug and was not.
 * The old pill read `status.muted` correctly — that value comes from the page
 * calling the PLAYER's own isMuted() (page.ts postMuted) and crossing the
 * bridge, so it was never stale. What it did was swap its label to "🔊 Sound"
 * and keep sitting there at 60% white on a 16%-mint ground: low contrast,
 * no longer prompting anything, still taking band width. The fix is not to the
 * state read — that was already right — it is that an answered prompt should
 * stop being a prompt.
 */
function SoundControl() {
  const api = usePlayerApi();
  const status = usePlayerStatus();

  // Respect Reduce Motion. Starts true so a motion-sensitive user never sees
  // even one frame of pulse before the answer comes back.
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => {
      if (alive) setReduceMotion(on);
    });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  const shouldPulse = status.muted && !hasUnmutedOnce && !reduceMotion;

  // Scale, not opacity or layout: a transform never re-measures, so the band
  // cannot change height mid-pulse and the player cannot resize under it.
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (!shouldPulse) {
      cancelAnimation(pulse);
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withSequence(
        withTiming(1.06, { duration: 650 }),
        withTiming(1, { duration: 650 })
      ),
      -1,
      false
    );
    return () => {
      cancelAnimation(pulse);
      pulse.value = 1;
    };
  }, [shouldPulse, pulse]);

  const pulseStyle = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }));

  // The bridge calls are untouched — same two lines, same order, same
  // persisted-choice split between a deliberate unmute and a deliberate mute.
  //
  // This pill never had a resume of its own, so on a player the unmute
  // paused it turned sound on over a stopped video. It gets the fix for free
  // now that keeping playback running is decided inside cmd:'unmute'.
  const toggle = useCallback(() => {
    if (status.muted) {
      api.unmute();
      storage.setSessionUnmuted(true);
      hasUnmutedOnce = true;
    } else {
      // A deliberate mute is also a user choice, and is persisted as one —
      // the same split the web draws between handleUserMute (persisted) and
      // handleAutoMuted (never persisted).
      api.mute();
      storage.setSessionUnmuted(false);
    }
  }, [api, status.muted]);

  /**
   * ONE CONTROL THAT MORPHS (Radek, 2026-10-06: "make the mute/unmute button
   * more smooth, it looks weird"). It used to be two different components
   * swapped on the state flip — a mint pill, then a grey circle — so it
   * jumped. Now it is one pill: the colour eases mint <-> quiet, the label
   * fades and the width settles (a layout transition), and the two icons
   * cross-fade, all on one 260 ms clock.
   */
  const muted = useSharedValue(status.muted ? 1 : 0);
  useEffect(() => {
    muted.value = withTiming(status.muted ? 1 : 0, { duration: 260, easing: Easing.out(Easing.cubic) });
  }, [status.muted, muted]);
  const pillStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(muted.value, [0, 1], ['rgba(242,245,243,0.10)', '#5ee6a8']),
    shadowOpacity: muted.value * 0.35,
  }));
  const offIcon = useAnimatedStyle(() => ({ opacity: muted.value }));
  const onIcon = useAnimatedStyle(() => ({ opacity: 1 - muted.value }));

  return (
    <Animated.View style={[styles.soundSlot, pulseStyle]} layout={LinearTransition.duration(260)}>
      <Pressable
        onPress={toggle}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={status.muted ? 'Turn on sound' : 'Sound on. Tap to mute.'}
        accessibilityHint={status.muted ? 'Plays this video with sound' : undefined}
      >
        {({ pressed }) => (
          <Animated.View
            layout={LinearTransition.duration(260)}
            style={[styles.soundPill, pillStyle, pressed && styles.soundPressed]}
          >
            <Animated.View style={styles.soundIcons}>
              <Animated.View style={[styles.soundIconLayer, onIcon]}>
                <SoundIcon on color="rgba(242,245,243,0.92)" size={14} />
              </Animated.View>
              <Animated.View style={[styles.soundIconLayer, offIcon]}>
                <SoundIcon on={false} color="#06130d" size={14} />
              </Animated.View>
            </Animated.View>
            {status.muted && (
              <Animated.Text
                entering={FadeIn.duration(200).delay(60)}
                exiting={FadeOut.duration(120)}
                style={styles.soundPromptText}
                numberOfLines={1}
              >
                Tap for sound
              </Animated.Text>
            )}
          </Animated.View>
        )}
      </Pressable>
    </Animated.View>
  );
}

/**
 * The speed control. IT LIVES IN THE BAND, next to the level chip and the sound
 * control — never over the player, for the same embed-terms reason
 * SoundControl is here and not floating over the frame.
 *
 * A SEGMENTED CONTROL, NOT A CYCLING CHIP. Three side-by-side rates, tap one to
 * go straight to it. The cycling chip it replaces made 0.5× a two-tap journey
 * through 0.75× — and every intermediate tap actually changed playback speed,
 * so the user heard a rate they did not ask for on the way.
 *
 * THE OLD COMMENT HERE CLAIMED A SEGMENTED CONTROL WOULD PUSH THE ATTRIBUTION
 * ONTO A SECOND LINE. Measured, that premise was wrong: the attribution line is
 * ~220pt for a median channel name and has NEVER fitted beside the level chip
 * and sound pill — the band is already a two-line wrapping row today, on every
 * device width, in both sound states. At ~118pt this control still fits on
 * line 1 (worst case 303 of 335pt usable, muted, on a 375pt device), so the
 * band stays two lines and the player does not shrink. ~32pt of headroom; if a
 * larger text setting ever eats it, this control wraps to line 2 and the band
 * grows — degraded layout, never a player overlap.
 *
 * SLOW ONLY, and never above 1: the feature exists because some videos speak
 * too fast for a learner, and a 2x option in a comprehension app is a trap.
 *
 * THE OPTIONS ARE INTERSECTED WITH WHAT THE PLAYER REPORTS, never hardcoded.
 * getAvailablePlaybackRates() is per-video, and offering a rate the video does
 * not support means setPlaybackRate is silently ignored — a segment that looks
 * live and does nothing. Fewer than two real options is not a choice, so the
 * control falls back to a read-only reading of the current rate.
 */
const SPEED_OPTIONS = [0.5, 0.75, 1];

function SpeedControl() {
  const api = usePlayerApi();
  const status = usePlayerStatus();

  // Only rates this video actually offers, slowest first — reading order
  // matches the ladder, so "further left = slower" is learnable at a glance.
  const options = useMemo(() => {
    if (!status.availableRates) return null;
    const offered = SPEED_OPTIONS.filter((r) => status.availableRates?.includes(r));
    return offered.length > 1 ? offered : null;
  }, [status.availableRates]);

  // Nothing to choose between — or the player has not reported yet, which is
  // the case for the moment after every swap. Show the truth, offer nothing.
  if (!options) {
    return (
      <View
        accessibilityRole="text"
        accessibilityLabel={`Playback speed ${formatRate(status.rate)} times`}
        style={[styles.speedGroup, styles.speedGroupIdle]}
      >
        <Text style={styles.speedIdleText}>{formatRate(status.rate)}×</Text>
      </View>
    );
  }

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel="Playback speed"
      style={styles.speedGroup}
    >
      {options.map((rate) => {
        // Compared against the PLAYER's confirmed rate, never what we asked
        // for. A request the video ignored must leave the old segment lit.
        const active = status.rate === rate;
        return (
          <Pressable
            key={rate}
            onPress={() => {
              // EXACTLY the two calls the cycling chip made — the bridge and
              // the persisted preference are untouched by this change. Only
              // which value gets passed is different: the one tapped, rather
              // than the next one round the loop.
              api.setRate(rate);
              setStoredRate(rate);
            }}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`Playback speed ${formatRate(rate)} times`}
            // Vertical only. The segments touch, so horizontal slop would
            // overlap a neighbour's target and hand taps to the wrong rate.
            // 11pt each way lifts the ~22pt row to a 44pt effective target.
            hitSlop={{ top: 11, bottom: 11 }}
            style={({ pressed }) => [
              styles.speedSegment,
              active && styles.speedSegmentOn,
              pressed && !active && styles.speedSegmentPressed,
            ]}
          >
            <Text
              style={[styles.speedSegmentText, active && styles.speedSegmentTextOn]}
            >
              {formatRate(rate)}×
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** 1 → "1", 0.75 → "0.75". Trailing zeros read as noise on a chip this small. */
function formatRate(rate: number): string {
  return String(Math.round(rate * 100) / 100);
}

/**
 * F3 — replay the current line. IT LIVES IN THE BAND, next to the speed
 * control, never over the player — the same embed-terms rule as its
 * neighbours.
 *
 * Two modes, one button:
 *
 *   blank held    defers to the session's replay — the SAME action the button
 *                 in the answer bar performs, so the hold's own guards (reseat
 *                 reset, slip-debounce stamp) run. Going around them with a
 *                 raw seek here would race the hold's re-assert pause and
 *                 kill the replay dead — measured behaviour, not caution.
 *   playing       reads the bridge clock once (a per-tap JS-thread read of
 *                 the shared values, not a per-frame subscription), finds the
 *                 line the playhead is in — or the one that just finished —
 *                 and seeks to its start, padded because embed seeks land
 *                 within ±0.5s.
 *
 * Before the first cue there is nothing behind the playhead to replay; the
 * button still seeks to 0, which restarts the intro — the least surprising
 * reading of "hear that again".
 */
function ReplayCueButton({ cues }: { cues: Video['cues'] }) {
  const api = usePlayerApi();
  const { anchorTime, anchorAt, isPlaying, rate } = usePlayerClock();
  const { replay, held } = useRecallReplay();

  const onPress = useCallback(() => {
    if (held) {
      replay();
      return;
    }
    const t = isPlaying.value
      ? anchorTime.value + ((Date.now() - anchorAt.value) / 1000) * rate.value
      : anchorTime.value;
    const start = currentCueStart(cues, t) ?? 0;
    api.seek(Math.max(0, start - SEEK_BACK_PAD_S));
    api.play();
  }, [held, replay, cues, api, anchorTime, anchorAt, isPlaying, rate]);

  if (cues.length === 0) return null;

  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="Replay this line"
      accessibilityHint="Plays the current sentence again"
      style={({ pressed }) => [styles.replayCue, pressed && styles.soundPressed]}
    >
      <Text style={styles.replayCueText}>↺</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0a0d0b' },
  emptyRoot: {
    alignItems: 'center',
    backgroundColor: '#0a0d0b',
    flex: 1,
    gap: 14,
    justifyContent: 'center',
    paddingHorizontal: 44,
  },
  emptyTitle: { color: '#f2f5f3', fontSize: 15, fontWeight: '700' },
  emptyBody: {
    color: 'rgba(242,245,243,0.6)',
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  emptyCta: {
    borderColor: 'rgba(242,245,243,0.25)',
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 4,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  emptyCtaPressed: { opacity: 0.7 },
  emptyCtaText: { color: '#f2f5f3', fontSize: 13, fontWeight: '700' },
  slide: { width: '100%', backgroundColor: '#0a0d0b' },
  playerArea: { flex: 1 },
  playerBox: {
    position: 'absolute',
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  poster: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  band: { paddingTop: 6 },
  bandEpisodes: { flex: 1 },
  bandTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    // THE SAME HEIGHT ON EVERY SLIDE. The sound pill (30pt, the row's tallest
    // child) and the speed/replay controls render on the ACTIVE slide only,
    // so without this an inactive row is just the ~20pt level chip. The
    // player box is measured from slide 0, so once slide 0 went inactive its
    // band shrank, its area grew ~10pt, and the frame reached into every
    // active slide's seam — clipping the top of the seek bar's dot wherever
    // it passed under the video (Radek, 2026-10-20: "it looks cheap").
    minHeight: SOUND_PILL_H,
    // Kept as a safety net rather than a mechanism: measured, this row is
    // 277.8 of 335pt usable on the narrowest supported device in its widest
    // (muted) state, so it fits. If a larger text setting ever breaks that,
    // the sound control drops to its own line still right-aligned — the band
    // grows, and nothing is ever drawn over the player.
    flexWrap: 'wrap',
  },
  bandTopLeft: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: 8,
  },
  /** paddingTop 8 reproduces exactly what the old row's `gap` gave between its
      wrapped lines, so splitting the row did not change the band's height. */
  bandAuthor: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  /** A show's band fills the screen under the video: the channel's link sits at
      the very bottom, just above the tab bar (Radek, 2026-12-29). */
  bandAuthorEpisodes: { marginTop: 'auto' },
  level: {
    backgroundColor: 'rgba(94,230,168,0.16)',
    borderRadius: 6,
    color: '#5ee6a8',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  /** Anchors the control to the empty right end of the band's top row. */
  soundSlot: { marginLeft: 'auto' },
  /**
   * THE PROMPT, and it is deliberately the loudest thing in the band.
   *
   * The old treatment was a 10%-white chip with 60%-white text — quieter than
   * the level chip beside it, for the one control the user MUST find before
   * the app makes any sense. This inverts that: solid mint, near-black 800
   * text. It is the only filled-mint element in the band while it shows, and
   * it stops existing the moment sound is on, so it can afford to shout.
   */
  soundPill: {
    alignItems: 'center',
    borderRadius: 999,
    flexDirection: 'row',
    gap: 7,
    height: SOUND_PILL_H,
    justifyContent: 'center',
    minWidth: 36,
    paddingHorizontal: 10,
    shadowColor: '#5ee6a8',
    shadowOffset: { height: 0, width: 0 },
    shadowRadius: 8,
  },
  soundIcons: { height: 14, width: 17 },
  soundIconLayer: { left: 0, position: 'absolute', top: 0 },
  soundPromptText: { color: '#06130d', fontSize: 12, fontWeight: '800', letterSpacing: 0.2 },
  soundPressed: { opacity: 0.7 },
  /** Quiet, like soundToggle — replay is a convenience, not a call to action. */
  replayCue: {
    alignItems: 'center',
    backgroundColor: 'rgba(242,245,243,0.10)',
    borderRadius: 999,
    justifyContent: 'center',
    minWidth: 34,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  replayCueText: { color: 'rgba(242,245,243,0.75)', fontSize: 14, fontWeight: '700' },
  /**
   * THE SPEED CONTROL DOES NOT SHARE THE LEVEL CHIP'S SHAPE, ON PURPOSE.
   *
   * The level chip is a borderless radius-6 tag and is NOT interactive. Anything
   * that looks like it reads as a label. The outer border and full rounding are
   * what say "this is a control" on a dark ground — and here they do a second
   * job: they GROUP the three segments. Without the container, three loose
   * numbers next to a "B1" tag read as metadata, not as a choice.
   *
   * Measured ~118pt with all three options (37.5 + 44.9 + 30 + 4 padding + 2
   * border). See SpeedControl's header for how that lands in the band.
   */
  speedGroup: {
    alignItems: 'center',
    backgroundColor: 'rgba(242,245,243,0.10)',
    borderColor: 'rgba(242,245,243,0.32)',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    padding: 2,
  },
  /**
   * Before the player has reported its rates — the state every slide starts in
   * for a moment after a swap.
   *
   * 0.78, not 0.45. At 45% on a #0a0d0b ground the whole control read as
   * disabled chrome, and since this is the first thing every slide shows, that
   * was the first impression the control ever made.
   */
  speedGroupIdle: { opacity: 0.78, paddingHorizontal: 8 },
  speedIdleText: {
    color: '#f2f5f3',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
  },
  /**
   * minWidth keeps "1×" from collapsing to a sliver next to "0.75×" — a target
   * you can hit without aiming. Tabular numerals so the segments do not
   * re-measure when the active one changes weight.
   */
  speedSegment: {
    alignItems: 'center',
    borderRadius: 999,
    justifyContent: 'center',
    minWidth: 30,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  /**
   * THE ACTIVE SEGMENT IS MARKED THREE WAYS, NOT JUST BY COLOUR: a filled pill
   * behind it (shape), 800 against the others' 600 (weight), and
   * accessibilityState.selected (assistive tech). Any one of the three carries
   * the state on its own, so colour-blind users and VoiceOver users are not
   * relying on the mint fill to know which rate is live.
   */
  speedSegmentOn: { backgroundColor: '#5ee6a8' },
  speedSegmentPressed: { backgroundColor: 'rgba(242,245,243,0.14)' },
  speedSegmentText: {
    color: 'rgba(242,245,243,0.62)',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  speedSegmentTextOn: { color: '#06130d', fontWeight: '800' },
});
