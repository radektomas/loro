import { createContext, memo, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated as RNAnimated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  ZoomIn,
} from 'react-native-reanimated';
import type { Cue, Word } from '@loro/core/types';
import { tierFor } from '@loro/core/levels';
import { normalizeAnswer, type AnswerMatch } from '@loro/core/srs';
import { learnStep, type LearnStep } from '@loro/core/roadmap';
import { storage } from '@loro/core/storage';
import { StepPips } from '../vocab/learnColors';
import { usePlayerClock } from '../player/PlayerHost';
import { useRecallAnswer, useRecallView } from './RecallHost';
import {
  CELEBRATE_MS,
  FeatherBurst,
  LoroCelebration,
  useReduceMotion,
} from './Celebration';
import { flog } from './recall';
import { buildCueSpans, cueIndexAt, wordIndexAt } from './subtitles';

/**
 * Karaoke subtitles for the active slide.
 *
 * THE 60fps PATH, and where each piece runs:
 *
 *   UI thread, every frame   extrapolate the clock from the anchor, find the
 *                            cue and word indices, write them to shared values
 *   UI thread, every frame   each word's highlight style reads wordIndex
 *   JS thread, ~3x/second    ONLY when the cue index changes, re-render the
 *                            line of words
 *
 * Nothing crosses to JS per frame, and nothing crosses the WebView bridge at
 * all — the clock is the local anchor plus elapsed time. That is the whole
 * point of the optimistic model: the web reads video.currentTime in a rAF loop
 * and RN cannot afford the equivalent RPC.
 *
 * The web calls setWordIndex EVERY frame and lets React bail on an unchanged
 * value. That would be a wasted render pass here, so the change detection is
 * explicit: the word highlight never touches React at all, and the cue does so
 * only on a real transition.
 *
 * CHECKPOINT F adds the blank, and adds it WITHOUT touching any of the above.
 * The hold, its re-seat clamp and the typed input live in RecallHost/RecallBar,
 * not here — this component only swaps one word's <Text> for a blank slot when
 * the plan says the visible cue has one. The frame callback below is untouched,
 * and the blank slot re-renders on keystroke while the highlight never does.
 */
/**
 * MEMOISED because its parent re-renders for reasons that are none of its
 * business. Slide subscribes to the player's status — playing, muted, rate,
 * loaded id — and every one of those re-rendered this track and its per-word
 * animated nodes. All five props below are stable while a cue is on screen,
 * which is the promise this component already made; the memo is what finally
 * keeps it.
 */
/**
 * The spotlight's match rule. Deliberately looser than the app's
 * normalizeSurface: a coach mark only has to find the word a human named, so
 * accents and punctuation are stripped and nothing depends on the result.
 */
function normalizeSpotlight(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ñ]/g, '');
}

/**
 * THE BAND'S HEIGHT IS AN INVARIANT, AND THIS IS WHAT KEEPS IT ONE.
 *
 * The player frame is positioned once, from the first slide's layout, on
 * the assumption that every band is the same height (FeedScreen
 * onAreaLayout). The track had a MINIMUM height and no maximum, so a long
 * cue at 26pt wrapped past it, the band grew, and the fixed frame sat over
 * the seek bar and the top of the words. Measured against the live catalog
 * on 2026-09-15: 86 of 374 videos had at least one such cue (worst +106pt),
 * and the spelled-out numerals of 2026-09-07 added several ("mil
 * novecientos setenta y nueve y mil novecientos noventa y siete"). Radek
 * saw four to seven of them in one scrolling session.
 *
 * So the track is now a FIXED height that clips, and a cue that would not
 * fit at 26pt is set smaller — the largest of these tiers whose estimated
 * layout fits the budget. The estimate is a character-width model against
 * the track's measured width; it errs generous (wider chars than the font
 * really draws), so it steps down a beat early rather than a beat late.
 */
const SIZE_TIERS = [
  { fontSize: 26, lineHeight: 34 },
  { fontSize: 22, lineHeight: 30 },
  { fontSize: 19, lineHeight: 26 },
  { fontSize: 16, lineHeight: 22 },
] as const;
type SizeTier = (typeof SIZE_TIERS)[number];
/** The track's fixed height — the web's min-h-[11rem], now a max too. */
const TRACK_H = 176;
/** Horizontal padding each chip adds around its text (styles.word). */
const CHIP_PAD_W = 12;
/** Vertical padding each chip adds (styles.word), so a row is lineHeight + this. */
const CHIP_PAD_H = 4;
/** Bold glyph width as a fraction of the font size — generous on purpose. */
const CHAR_W = 0.56;
/** Must match styles.translation's lineHeight: the size estimate counts
    the translation's lines against the fixed track. */
const TRANSLATION_LINE_H = 24;
/** Average glyph width at the translation's 18pt, generous like CHAR_W. */
const TRANSLATION_CHAR_W = 9;
const TRANSLATION_MAX_LINES = 2;

/**
 * THE BLANK IS WIDER THAN ITS WORD (Radek, 2026-10-12: "the sentence was too
 * long and I didn't see the empty blank, it was hidden up"). BlankSlot draws
 * a fixed-point slot sized for the gloss prompt ("taxi driver") plus, for a
 * level blank, the tier chip — far wider than "taxista" measured as text.
 * Estimating the line from the word alone under-counted a row, the fixed
 * track overflowed, and it clips at the TOP, where an early blank sits. So
 * the blank's word is measured at the slot's real width.
 */
type BlankEstimate = { index: number; width: number };
const TIER_CHIP_CHAR_W = 7;
const TIER_CHIP_PAD_W = 10 + 4; // chip padding + the row gap

/** The recall blank's step chip (●○○): three 7pt pips, their gaps, padding and the row gap. */
const STEP_CHIP_W = 3 * 7 + 2 * 4 + 10 + 4;

export function blankSlotWidth(
  answerLength: number,
  gloss: string,
  tier: string | null,
  stepChip = false
): number {
  const slot = Math.max(4, answerLength + 1, Math.min(gloss.length, 14)) * APPROX_CHAR_PT;
  return (
    slot +
    (tier ? tier.length * TIER_CHIP_CHAR_W + TIER_CHIP_PAD_W : 0) +
    (stepChip ? STEP_CHIP_W : 0)
  );
}

function sizeFor(
  words: readonly { text: string }[],
  translation: string,
  innerWidth: number,
  blank: BlankEstimate | null = null
): SizeTier {
  if (innerWidth <= 0) return SIZE_TIERS[0];
  const tl = Math.min(
    TRANSLATION_MAX_LINES,
    Math.max(1, Math.ceil((translation.length * TRANSLATION_CHAR_W) / innerWidth))
  );
  for (const tier of SIZE_TIERS) {
    let rows = 1;
    let x = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const ww =
        blank && i === blank.index
          ? blank.width + CHIP_PAD_W
          : w.text.length * tier.fontSize * CHAR_W + CHIP_PAD_W;
      if (x > 0 && x + ww > innerWidth) {
        rows++;
        x = ww;
      } else {
        x += ww;
      }
    }
    const height = rows * (tier.lineHeight + CHIP_PAD_H) + 8 + tl * TRANSLATION_LINE_H;
    if (height <= TRACK_H) return tier;
  }
  return SIZE_TIERS[SIZE_TIERS.length - 1];
}

/** The cue's size, read by every word chip in the line. */
const SizeContext = createContext<SizeTier>(SIZE_TIERS[0]);

export const Karaoke = memo(function Karaoke({
  cues,
  language,
  active,
  videoKey,
  spotlight,
  onWordTap,
}: {
  cues: Cue[];
  language: string;
  /** Only the slide that owns the player runs its loop. A background slide
      reading the shared clock would highlight against another video's time. */
  active: boolean;
  /**
   * This slide's video id, checked against the recall plan's own. FlashList
   * recycles cells, so without it a cell that used to show the active video
   * could draw its blank into a different video's line.
   */
  videoKey: string;
  /**
   * Tapping a word opens the save sheet. Only the ACTIVE slide renders words at
   * all (cueIndex stays -1 otherwise), so this can never fire for a background
   * slide — the guard is structural rather than a check.
   */
  onWordTap?: (word: Word, cueIndex: number) => void;
  /**
   * POINT AT ONE WORD — the onboarding walkthrough, and nothing else.
   *
   * The taste reel stops its first clip on a cue and asks the user to tap a
   * specific word; without a mark, "tap a word you don't know" on a line of
   * nine words is a guess. This draws a ring around that one word while its cue
   * is on screen.
   *
   * Matched on the NORMALISED surface rather than a word index, because the
   * script names a word ("como") and the same surface can appear more than once
   * in a cue. The first match in the cue wins, which is the one the hold was
   * placed on.
   *
   * Null everywhere in the real feed. Nothing else may set it: a coach mark in
   * the feed would be an instruction on a screen the user is not being taught.
   */
  spotlight?: { cueIndex: number; surface: string } | null;
}) {
  const { anchorTime, anchorAt, isPlaying, rate } = usePlayerClock();
  const spans = useMemo(() => buildCueSpans(cues), [cues]);

  const cueIndexSv = useSharedValue(-1);
  const wordIndexSv = useSharedValue(-1);
  const [cueIndex, setCueIndex] = useState(-1);

  // A new video: drop the previous one's indices before the first frame runs.
  useEffect(() => {
    cueIndexSv.value = -1;
    wordIndexSv.value = -1;
    setCueIndex(-1);
  }, [spans, cueIndexSv, wordIndexSv]);

  const frame = useFrameCallback(() => {
    'worklet';
    // Extrapolation from the anchor, done here on the UI thread. PlayerHost
    // used to carry a JS-thread twin of this arithmetic for its drift readout;
    // that readout and its sampler are gone, so this is now the only copy.
    //
    // THE RATE FACTOR IS WHAT KEEPS WORDS ON THE BEAT AT NON-1x SPEEDS. Wall
    // clock is not media clock below 1x — at 0.5x an unscaled model advances
    // twice as fast as the speech, so the highlight reaches the end of the line
    // while the speaker is halfway through it, then snaps back on the next
    // anchor. Multiplying here is the entire fix, and at rate 1 it is a no-op.
    const t = isPlaying.value
      ? anchorTime.value + ((Date.now() - anchorAt.value) / 1000) * rate.value
      : anchorTime.value;

    const ci = cueIndexAt(spans, t, cueIndexSv.value);
    if (ci !== cueIndexSv.value) cueIndexSv.value = ci;

    const wi = wordIndexAt(spans, ci, t);
    if (wi !== wordIndexSv.value) wordIndexSv.value = wi;
  }, false);

  useEffect(() => {
    frame.setActive(active);
  }, [active, frame]);

  // The only JS hop, and only on a real cue transition.
  useAnimatedReaction(
    () => cueIndexSv.value,
    (next, previous) => {
      if (next !== previous) runOnJS(setCueIndex)(next);
    },
    []
  );

  const cue = cueIndex >= 0 ? cues[cueIndex] : null;

  /**
   * Which word index carries the ring, or -1. Resolved here rather than in the
   * map below so the normalisation runs once per cue instead of once per word,
   * and so "the cue is not the spotlit one" is a single cheap comparison.
   */
  const spotlitIndex = useMemo(() => {
    if (!spotlight || !cue || spotlight.cueIndex !== cueIndex) return -1;
    return cue.words.findIndex(
      (w) => normalizeSpotlight(w.text) === normalizeSpotlight(spotlight.surface)
    );
  }, [spotlight, cue, cueIndex]);

  /**
   * CHECKPOINT F. Is there a blank on the cue currently on screen?
   *
   * The plan is the ACTIVE video's, held once in RecallHost, so the videoKey
   * check is what keeps a recycled cell honest. When recall is flagged off the
   * context value is null and everything below is dead code.
   *
   * Note the blank is drawn from the moment its cue is VISIBLE, not from the
   * moment the hold engages — the web does the same, and deliberately: you see
   * the gap coming, hear the word spoken into it, and only then does the video
   * stop for you to type.
   */
  const recall = useRecallView();
  const blank =
    recall && recall.videoKey === videoKey && cueIndex >= 0
      ? (recall.byCue.get(cueIndex) ?? null)
      : null;
  const blankResult = blank ? (recall?.results.get(cueIndex) ?? null) : null;

  /**
   * CELEBRATING — true for CELEBRATE_MS after a correct answer, exactly the
   * web's `celebrating` (SubtitleTrack.tsx:97, set in gradeBlank).
   *
   * FIRED ON THE TRANSITION, NOT ON THE VALUE, and the difference is what
   * keeps a recycled cell honest. `results` is a Map that PERSISTS for the
   * life of the plan, so a cue that was answered ten seconds ago still reads
   * 'correct' — rendering the hop whenever blankResult === 'correct' would
   * replay it every time the cue came back on screen, and again on every
   * FlashList remount. Only a null -> 'correct' change is a fresh answer.
   *
   * The `undefined` seed is the other half of that: on the first run of this
   * effect there is no previous value to compare against, and a cell that
   * mounts already showing a graded cue must not read as a new answer. So the
   * first observation only records, never celebrates.
   */
  const previousResult = useRef<AnswerMatch | null | undefined>(undefined);
  const [celebrating, setCelebrating] = useState(false);
  /**
   * THE TIMER IS A REF, NOT AN EFFECT CLEANUP, and that is a bug fix rather
   * than a style preference. Tying it to this effect's cleanup means the cue
   * advancing cancels it — and the cue DOES advance mid-celebration, because
   * the player resumes 600ms after grading while this runs for 1200ms. The
   * clear would fire with no re-arm, `celebrating` would stick at true
   * forever, and because the flag never falls back to false the NEXT correct
   * answer could not remount the hop: setCelebrating(true) on an already-true
   * flag changes nothing, so Loro would appear exactly once per session.
   *
   * Clear-then-set on a ref is the web's own shape (SubtitleTrack.tsx:269-270)
   * and survives any number of cue changes underneath it.
   */
  const celebrationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (celebrationTimer.current) clearTimeout(celebrationTimer.current);
    },
    []
  );
  useEffect(() => {
    const previous = previousResult.current;
    previousResult.current = blankResult;
    if (previous === undefined) return;
    // 'almost' celebrates too — it grades as correct, so it gets the same hop
    // in the near-miss yellow. Only 'wrong' stays uncelebrated.
    if (blankResult === null || blankResult === 'wrong') return;
    if (previous !== null && previous !== 'wrong') return;
    setCelebrating(true);
    if (celebrationTimer.current) clearTimeout(celebrationTimer.current);
    celebrationTimer.current = setTimeout(() => setCelebrating(false), CELEBRATE_MS);
  }, [blankResult]);

  /**
   * TEMPORARY [loro:F] diagnostic. If a blank is planned for the visible cue
   * but its wordIndex does not point at the word core chose, the line renders
   * that word normally — karaoke-highlighted green as it is spoken, which
   * looks exactly like "the blank is showing the answer". This log names both
   * so the two cases can be told apart on device.
   */
  useEffect(() => {
    if (!blank) return;
    const target = cue?.words[blank.wordIndex]?.text;
    flog(
      `slot cue=${cueIndex} wordIndex=${blank.wordIndex} ` +
        `expects="${blank.word.text}" lineHas="${target ?? '<none>'}"` +
        (target && normalizeAnswer(target) === normalizeAnswer(blank.word.text)
          ? ''
          : '  <-- MISMATCH, blank is on the wrong word')
    );
  }, [blank, cue, cueIndex]);

  const [trackWidth, setTrackWidth] = useState(0);
  const translation = cue ? (cue.translations[language] ?? cue.translations.en ?? '') : '';
  /**
   * Your word's step before you type it (learnColors, Radek 2026-12-07):
   * the chip left of the blank says how many of its 3 right answers it has.
   * Read once per planned blank, from storage, like the planner does.
   */
  const recallStep = useMemo<LearnStep | null>(
    () => (blank && blank.kind === 'recall' ? learnStep(blank.word.text, storage.getSavedWords()) : null),
    [blank]
  );
  // An unanswered blank is measured at its slot's width, not its word's.
  const blankEstimate = useMemo<BlankEstimate | null>(
    () =>
      blank && !blankResult
        ? {
            index: blank.wordIndex,
            width: blankSlotWidth(
              blank.word.text.length,
              blank.word.translation,
              blank.kind === 'level' ? tierFor(blank.word.level).name : null,
              recallStep !== null
            ),
          }
        : null,
    [blank, blankResult, recallStep]
  );
  const size = useMemo(
    () => (cue ? sizeFor(cue.words, translation, trackWidth - 32, blankEstimate) : SIZE_TIERS[0]),
    [cue, translation, trackWidth, blankEstimate]
  );

  return (
    <View
      style={styles.track}
      onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
    >
      {cue ? (
        <SizeContext.Provider value={size}>
          <View style={styles.line}>
            {cue.words.map((word, index) => {
              if (blank && index === blank.wordIndex) {
                // Answered: reveal the cue's own surface form with a short
                // confirmation (the web's resolved branch, SubtitleTrack:393).
                if (blankResult) {
                  return (
                    <RevealedWord
                      key={`${cueIndex}-${index}-r`}
                      text={word.text}
                      result={blankResult}
                      kind={blank.kind}
                      celebrating={celebrating}
                      learned={recall?.learned.has(cueIndex) ?? false}
                      stepTo={recall?.steppedUp.get(cueIndex) ?? null}
                    />
                  );
                }
                // Waiting. A plain View, never a Pressable and never a
                // TextInput — see RecallBar for why the real input is not in
                // this line (R5: it would compete with the list's pan).
                return (
                  <BlankSlot
                    key={`${cueIndex}-${index}-b`}
                    answerLength={blank.word.text.length}
                    gloss={blank.word.translation}
                    kind={blank.kind}
                    // The tier chip names the word's OWN band, which is what
                    // the web labels it with (SubtitleTrack.tsx:338) — not the
                    // user's level. They differ whenever the exact band had no
                    // material in this video.
                    tier={blank.kind === 'level' ? tierFor(blank.word.level).name : null}
                    step={recallStep}
                  />
                );
              }
              return (
                <KaraokeWord
                  key={`${cueIndex}-${index}`}
                  text={word.text}
                  index={index}
                  current={wordIndexSv}
                  spotlit={index === spotlitIndex}
                  onPress={
                    onWordTap ? () => onWordTap(word, cueIndex) : undefined
                  }
                />
              );
            })}
          </View>
          <Text style={styles.translation} numberOfLines={TRANSLATION_MAX_LINES}>
            {translation}
          </Text>
        </SizeContext.Provider>
      ) : (
        // Reserve the height so the band — and therefore the player box above
        // it — never resizes mid-playback. The web file's note applies: a
        // stable frame beats a few pixels of extra player.
        <View style={styles.placeholder} />
      )}
      {/* Loro, absolute at the top of THIS box — which is the band, below the
          player. Mounted only while celebrating so the hop restarts cleanly on
          the next correct answer rather than needing a reset.

          LAST CHILD ON PURPOSE (2026-09-01, Radek on device): RN paints later
          siblings on top, and as the track's FIRST child the hop lost to any
          cue tall enough to reach the track's top — a three-line line plus
          translation fills the 176pt box, and "¡Correcto!" played out behind
          the words. The reward must win the stack: it is 1.05s long, pointer-
          transparent, and its pill has a solid ground, so briefly covering a
          corner of the line is the web's own trade. hopLayer carries a zIndex
          as the belt to this brace. */}
      {celebrating && blankResult && blankResult !== 'wrong' && (
        <LoroCelebration variant={blankResult} />
      )}
    </View>
  );
});

/**
 * One word. Its highlight is an animated style reading a shared value, so the
 * transition happens entirely on the UI thread — this component never
 * re-renders while the cue is on screen.
 */
function KaraokeWord({
  text,
  index,
  current,
  spotlit,
  onPress,
}: {
  text: string;
  index: number;
  current: { value: number };
  /** The walkthrough's ring. False for every word in the real feed. */
  spotlit?: boolean;
  onPress?: () => void;
}) {
  const boxStyle = useAnimatedStyle(() => ({
    backgroundColor: current.value === index ? '#5ee6a8' : 'transparent',
  }));
  const textStyle = useAnimatedStyle(() => ({
    color: current.value === index ? '#06130d' : '#f2f5f3',
  }));

  /**
   * THE RING BREATHES, and it is a JS-driven loop rather than the shared-value
   * pattern the highlight uses. That is deliberate: the highlight runs on every
   * word of every cue at 60fps and must never touch the JS thread, while this
   * runs on exactly one word of one cue of one clip, once per install. Paying
   * for a worklet here would buy nothing and cost a reader's attention.
   *
   * Reduced Motion is honoured by holding it at full opacity — the ring is the
   * instruction, so it may fade but it may never disappear.
   */
  const pulse = useSharedValue(1);
  const reducedMotion = useReducedMotion();
  useEffect(() => {
    if (!spotlit) {
      cancelAnimation(pulse);
      pulse.value = 1;
      return;
    }
    if (reducedMotion) {
      pulse.value = 1;
      return;
    }
    // Floor at 0.55, not 0.35: the ring is the instruction and the video is
    // paused behind it, so the breath may soften it but never near-hide it.
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.55, { duration: 620 }),
        withTiming(1, { duration: 620 })
      ),
      -1,
      false
    );
    return () => cancelAnimation(pulse);
  }, [spotlit, reducedMotion, pulse]);

  const ringStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const size = useContext(SizeContext);

  /**
   * Pressable OUTSIDE the animated view, so the touch target is the word's own
   * padded box and the highlight styling stays untouched — the highlight is a
   * UI-thread animated style and must not be re-rendered by press state.
   *
   * `hitSlop` widens the target without widening the layout: the words wrap as
   * a line of text, so growing the box would re-flow the line mid-playback.
   */
  return (
    <Pressable onPress={onPress} disabled={!onPress} hitSlop={6}>
      <Animated.View style={[styles.word, boxStyle]}>
        {/* Behind the text and inside the word's own box, so the line does not
            re-flow when the ring appears — a coach mark that shifted the
            subtitle would move the very word it is pointing at. */}
        {spotlit && (
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.spotlightRing, ringStyle]}
          />
        )}
        <Animated.Text style={[styles.wordText, size, textStyle]}>{text}</Animated.Text>
      </Animated.View>
    </Pressable>
  );
}

/**
 * The gap in the line, showing what you have typed so far.
 *
 * THE ONLY THING IN THIS FILE THAT SUBSCRIBES TO THE ANSWER. It is its own
 * component precisely so a keystroke re-renders 30pt of underline and nothing
 * else — Karaoke itself reads the plan, which changes once per slide, so the
 * "never re-renders while a cue is on screen" property survives typing.
 *
 * Width is seeded from the answer's own length, the same length leak the web
 * accepts by sizing its input in `ch` (SubtitleTrack.tsx:358-364). RN has no
 * `ch`, so this approximates one at the line's 26pt bold.
 */
function BlankSlot({
  answerLength,
  gloss,
  kind,
  tier,
  step = null,
}: {
  /** Length of the word being recalled — sizes the slot. */
  answerLength: number;
  /** The word's gloss. It is the PROMPT shown in the empty slot, and its length
      feeds the web's width formula. */
  gloss: string;
  kind: 'recall' | 'level';
  /** Tier name for a level blank, null for recall. */
  tier: string | null;
  /** A recall blank's word: how many of its 3 right answers it has (learnColors). */
  step?: LearnStep | null;
}) {
  const answer = useRecallAnswer();
  const size = useContext(SizeContext);
  const isLevel = kind === 'level';
  const color = isLevel ? LEVEL : ACCENT;
  // The web's own width formula (SubtitleTrack.tsx:358-364), in points rather
  // than `ch`. It leaks the answer's length; that is the web's trade and is
  // kept rather than quietly tightened.
  const width =
    Math.max(4, answerLength + 1, Math.min(gloss.length, 14)) * APPROX_CHAR_PT;
  /**
   * How far the rule has to reach. The box is `minWidth: width` but GROWS with
   * whatever is typed into it — and a long answer must not run past the end of
   * the underline. This over-estimates the typed width at the line's 26pt bold
   * and the surplus dashes are clipped, which costs a few empty Views and
   * removes a whole class of "the rule stops halfway" bug.
   */
  const ruleWidth = Math.max(width, answer.length * (APPROX_CHAR_PT + 4) + 24);

  return (
    <View style={styles.blankRow}>
      {isLevel && tier && (
        <View style={styles.tierChip}>
          <Text style={styles.tierChipText}>{tier}</Text>
        </View>
      )}
      {/* Your word's road to learned, where you write it: ●○○ (2026-12-07). */}
      {!isLevel && step !== null && (
        <View style={styles.stepChip}>
          <StepPips step={step} size={7} dim="rgba(242,245,243,0.22)" />
        </View>
      )}
      <View style={[styles.word, styles.blank, { minWidth: width }]}>
        {/*
          THE ANSWER IS NEVER RENDERED HERE — only what the user has typed, and
          the gloss as a prompt while that is empty. That is the whole
          exercise: the web puts an <input> in the word's place whose value is
          the typed text and whose PLACEHOLDER is the gloss, so the Spanish
          word stays hidden until it is revealed (SubtitleTrack.tsx:340-370).
          Rendering the word here would hand over the answer and leave the
          blank as decoration.
        */}
        {answer.length > 0 ? (
          /**
           * LETTER BY LETTER, each one landing (2026-09-30 polish: "make
           * smoother the filling up of the words"). A letter is its own
           * element keyed by its position, so typing mounts ONE new letter
           * and only that one animates in; the ones already there stay put,
           * and a backspace simply unmounts the last. Native driver, no
           * layout animation: the slot's width is the same as before.
           */
          <View style={[styles.letters, { minHeight: size.lineHeight }]}>
            {[...answer].map((ch, i) => (
              <TypedLetter key={i} ch={ch} style={[styles.wordText, styles.blankSlotText, size, { color }]} />
            ))}
          </View>
        ) : (
          /**
           * The web's placeholder, ported down to its styling: 0.6em, medium
           * weight, the accent at half opacity (SubtitleTrack.tsx:368-370). It
           * is the same gloss the answer bar shows, and duplicated on purpose —
           * on the web the input IS the blank, so this is where the prompt has
           * always lived, and it is also what makes an empty slot legible as a
           * slot rather than as a gap in the sentence.
           */
          <Text
            style={[
              styles.blankPrompt,
              { lineHeight: size.lineHeight, minHeight: size.lineHeight },
              { color: isLevel ? LEVEL_HALF : ACCENT_HALF },
            ]}
            numberOfLines={1}
          >
            {gloss}
          </Text>
        )}
        <Rule color={color} dashed={!isLevel} width={ruleWidth} />
      </View>
    </View>
  );
}

/** One typed letter: rises a few points and fades in as it lands. */
function TypedLetter({ ch, style }: { ch: string; style: StyleProp<TextStyle> }) {
  const v = useRef(new RNAnimated.Value(0)).current;
  useEffect(() => {
    RNAnimated.spring(v, { toValue: 1, friction: 7, tension: 180, useNativeDriver: true }).start();
  }, [v]);
  return (
    <RNAnimated.Text
      style={[
        style,
        {
          opacity: v,
          transform: [
            { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [7, 0] }) },
            { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) },
          ],
        },
      ]}
    >
      {ch === ' ' ? '\u00a0' : ch}
    </RNAnimated.Text>
  );
}

/**
 * The slot's underline — DRAWN, not a border, and that is not a style choice.
 *
 * `borderStyle: 'dashed'` WITH A SINGLE-SIDE BORDER RENDERS NOTHING ON iOS.
 * RCTBorderDrawing.m:496-499 refuses the whole dashed image unless all four
 * border COLOURS are equal — and setting only borderBottomColor leaves the
 * other three at their default, so the check fails, it logs "Unsupported dashed
 * / dotted border style" and returns nil. No border image, no underline. That
 * is the Metro warning, and it is why the empty slot was invisible.
 *
 * Satisfying that check is not a fix either: the dashed path strokes the whole
 * outline at RCTMaxBorderInset (:501), so four equal colours would buy a dashed
 * BOX, not the web's dashed rule. A dashed underline is simply not expressible
 * through borderStyle here.
 *
 * So both kinds get the same drawn rule — solid for level, dashed for recall —
 * which also guarantees the two sit at identical geometry rather than one being
 * a border box and the other an overlay. Plain Views: identical on iOS and
 * Android, no native module, no rebuild.
 */
function Rule({
  color,
  dashed,
  width,
}: {
  color: string;
  dashed: boolean;
  /** Used only to count dashes; the rule itself stretches to the box. */
  width: number;
}) {
  if (!dashed) {
    return <View pointerEvents="none" style={[styles.rule, { backgroundColor: color }]} />;
  }
  // +2 so rounding and a mid-typing growth spurt can never leave a bald end.
  const count = Math.ceil(width / (DASH_W + DASH_GAP)) + 2;
  return (
    <View pointerEvents="none" style={styles.ruleClip}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[styles.dash, { backgroundColor: color }]} />
      ))}
    </View>
  );
}

/**
 * The revealed word, after grading.
 *
 * THE CONFIRMATION, DELIBERATELY SMALL. The web celebrates a correct answer for
 * 1200ms with a mascot hop and a feather burst (SubtitleTrack.tsx:268-278).
 * That budget does not fit here: the player resumes 600ms after grading, and an
 * animation still running when the video restarts reads as jank rather than
 * reward. So a quick scale pop plus a green fill that fades out, both finished
 * inside ~480ms — comfortably under the resume. The haptic already fires from
 * RecallHost, matching the web's navigator.vibrate.
 *
 * A miss gets one short shake, the restrained equivalent of animate-wrong.
 * Neither animation moves layout — scale and translateX are transforms — so the
 * line cannot reflow mid-reveal and shift the band under the player.
 */
function RevealedWord({
  text,
  result,
  kind,
  celebrating,
  learned,
  stepTo = null,
}: {
  text: string;
  result: AnswerMatch;
  kind: 'recall' | 'level';
  /** Whether the burst should be thrown — owned by Karaoke, see `celebrating`. */
  celebrating: boolean;
  /** This answer made the word LEARNED: gold instead of mint, a longer
      bloom, and a star that rises off the word (Radek, 2026-11-03, "B"). */
  learned: boolean;
  /** This answer moved the word one step (1 or 2 of 3): the step chip pops
      in beside the word with that pip filled (Radek, 2026-12-07). */
  stepTo?: 1 | 2 | null;
}) {
  const reduceMotion = useReduceMotion();
  const scale = useSharedValue(1);
  const shift = useSharedValue(0);
  const glow = useSharedValue(0);
  const star = useSharedValue(0);
  const gold = learned && result !== 'wrong';

  useEffect(() => {
    // globals.css drops .animate-correct/.animate-wrong to `animation: none`
    // under prefers-reduced-motion — the tint alone carries the result.
    if (reduceMotion) return;
    if (result !== 'wrong') {
      /**
       * loro-snap, transcribed. The web starts the word at 1.25 and lets it
       * settle THROUGH 1 rather than easing up to it: 1.25 -> 0.96 at 60% ->
       * 1.04 at 80% -> 1. The undershoot is what makes it read as a snap
       * rather than a zoom, and dropping it (this used to be a plain
       * 1.14 -> 1) is most of why the old version felt flat.
       *
       * 'almost' — a spelling near-miss that graded as correct — gets the
       * same snap with a yellow fill: a success beat, not a shake. Only the
       * feather burst is reserved for the exact answer.
       */
      scale.value = 1.25;
      scale.value = withSequence(
        withTiming(0.96, { duration: 210 }),
        withTiming(1.04, { duration: 70 }),
        withTiming(1, { duration: 70 })
      );
      // loro-bloom, 600ms. RN cannot animate textShadow, so the glow is a
      // fill behind the word — same read, and it was already built that way.
      glow.value = 1;
      glow.value = withTiming(0, { duration: gold ? 1100 : 600 });
      if (gold) {
        star.value = 0;
        star.value = withTiming(1, { duration: 1000, easing: Easing.out(Easing.cubic) });
      }
      return;
    }
    shift.value = withSequence(
      withTiming(-3, { duration: 55 }),
      withTiming(3, { duration: 55 }),
      withTiming(0, { duration: 55 })
    );
  }, [result, gold, scale, shift, glow, star, reduceMotion]);

  const boxStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }, { translateX: shift.value }],
  }));
  const glowStyle = useAnimatedStyle(() => ({ opacity: glow.value }));
  const starStyle = useAnimatedStyle(() => ({
    opacity: star.value < 0.15 ? star.value / 0.15 : 1 - (star.value - 0.15) / 0.85,
    transform: [{ translateY: -6 - star.value * 22 }, { scale: 0.7 + star.value * 0.5 }],
  }));
  const size = useContext(SizeContext);

  const tint =
    gold
      ? styles.revealLearned
      : result === 'wrong'
      ? styles.revealBad
      : result === 'almost'
        ? styles.revealAlmost
        : kind === 'level'
          ? styles.revealOkLevel
          : styles.revealOk;
  const glowColor =
    gold ? GOLD : result === 'almost' ? ALMOST : kind === 'level' ? LEVEL : ACCENT;

  /**
   * TWO BOXES, AND THE OUTER ONE EXISTS ONLY SO THE FEATHERS CAN LEAVE.
   *
   * revealBox clips (overflow:'hidden'), which it must — the glow is an
   * absolutely positioned fill and would otherwise square off the rounded
   * corners. The burst throws feathers up to 50pt out of a ~40pt box, so
   * nesting it inside that clip would cut every one of them off at the word's
   * edge. The wrapper does not clip and sizes to the same content, so the
   * feathers escape while the glow stays contained.
   */
  return (
    <View style={[styles.revealWrap, stepTo !== null && !gold && styles.revealWithStep]}>
      {stepTo !== null && !gold && (
        <Animated.View entering={reduceMotion ? undefined : ZoomIn.springify().damping(9)} style={styles.stepChip}>
          <StepPips step={stepTo} size={7} dim="rgba(242,245,243,0.22)" />
        </Animated.View>
      )}
      <Animated.View style={[styles.word, styles.revealBox, boxStyle]}>
        {/* The fill sits behind the text so the word stays readable through it. */}
        <Animated.View
          pointerEvents="none"
          style={[styles.revealGlow, { backgroundColor: glowColor }, glowStyle]}
        />
        <Text style={[styles.wordText, size, tint]}>{text}</Text>
      </Animated.View>
      {result !== 'wrong' && celebrating && <FeatherBurst variant={result} />}
      {gold && (
        <Animated.Text pointerEvents="none" style={[styles.learnedStar, starStyle]}>
          ★
        </Animated.Text>
      )}
    </View>
  );
}

/** One character's advance at the line's 26pt bold, near enough for sizing. */
const APPROX_CHAR_PT = 14;

/** Green = your own saved word coming back (SRS recall). */
const ACCENT = '#5ee6a8';
/** Learned: a deeper, warmer gold than the near-miss yellow, so the two never read alike. */
const GOLD = '#ffb627';
/** The near-miss yellow — 'almost right', warmer than the wrong-answer red. */
const ALMOST = '#f2c14e';
/** Blue = level practice. `--level` from the web's globals.css:15, unchanged. */
const LEVEL = '#57b3f2';
/** The web's placeholder:text-accent/50 and placeholder:text-level/50. */
const ACCENT_HALF = 'rgba(94,230,168,0.5)';
const LEVEL_HALF = 'rgba(87,179,242,0.5)';

/** The drawn dash and the gap after it. Sized against the 3pt rule so the
    result reads like a CSS dashed border rather than a dotted one. */
const DASH_W = 7;
const DASH_GAP = 5;
const RULE_H = 3;

const styles = StyleSheet.create({
  /** The typed letters, side by side on the line's baseline. */
  letters: { alignItems: 'flex-end', flexDirection: 'row' },
  // Matches the web's min-h-[11rem]: sized for the common worst case (a
  // three-line cue plus a two-line translation), not the average.
  /** FIXED, not min — see SIZE_TIERS. Clips at the top (content sits at the
      foot) in the rare case the smallest tier still does not fit; a clipped
      first line beats a frame over the seek bar. */
  track: { height: TRACK_H, overflow: 'hidden', justifyContent: 'flex-end', paddingHorizontal: 16 },
  placeholder: { height: TRACK_H },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  word: { borderRadius: 10, paddingHorizontal: 6, paddingVertical: 2 },
  /** Louder than a hairline ON PURPOSE (2026-09-01): the tap is the beat the
      whole reel hangs on — miss it and the promise clip has nothing to
      promise — so the ringed word fills and glows like a button rather than
      whispering. The fill sits BEHIND the text (see the render note) and
      vanishes under the solid highlight for the instant the karaoke lands on
      the word, which is fine: the highlight is louder still. */
  spotlightRing: {
    backgroundColor: 'rgba(94,230,168,0.2)',
    borderColor: '#5ee6a8',
    borderRadius: 8,
    borderWidth: 3,
    shadowColor: '#5ee6a8',
    shadowOffset: { height: 0, width: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 8,
  },
  wordText: { fontSize: 26, fontWeight: '700', lineHeight: 34 },
  blankRow: { alignItems: 'center', flexDirection: 'row', gap: 4 },
  /** Room at the foot of the box for the drawn rule, which overlays rather
      than adding height the way a real border did. */
  blank: { justifyContent: 'flex-end', paddingBottom: 6 },
  /** Holds the slot open at a word's height while it is empty — an empty Text
      has no line box, so without this the rule would sit under nothing and the
      line would jump when the first character lands. */
  blankSlotText: { minHeight: 34, textAlign: 'center' },
  /** The gloss prompt: the web's placeholder:text-[0.6em] placeholder:font-medium
      at the line's 26pt, on the same 34pt line box so the slot does not resize
      the moment the first character is typed. */
  blankPrompt: {
    fontSize: 16,
    fontWeight: '500',
    lineHeight: 34,
    minHeight: 34,
    textAlign: 'center',
  },
  /** Both rules span the box and sit at its foot, exactly where a
      border-bottom would have been. */
  rule: {
    borderRadius: RULE_H / 2,
    bottom: 0,
    height: RULE_H,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  /** Same box, but the dashes are laid out left-to-right and whatever runs
      past the end is clipped. */
  ruleClip: {
    bottom: 0,
    flexDirection: 'row',
    height: RULE_H,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
  },
  dash: {
    borderRadius: RULE_H / 2,
    flexShrink: 0,
    height: RULE_H,
    marginRight: DASH_GAP,
    width: DASH_W,
  },
  tierChip: {
    backgroundColor: 'rgba(87,179,242,0.16)',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  tierChipText: {
    color: '#57b3f2',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  /** Non-clipping host for the feather burst — see RevealedWord. Sizes to the
      word, so the line's wrap behaviour is unchanged by the extra level. */
  revealWrap: { position: 'relative' },
  /** A step-up reveal carries its chip on the left, like the blank did. */
  revealWithStep: { alignItems: 'center', flexDirection: 'row', gap: 4 },
  /** The recall blank's step (●○○), in the level tier chip's slot and shape. */
  stepChip: {
    backgroundColor: 'rgba(94,230,168,0.14)',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 4,
  },
  /** The reveal needs its own box so the glow can be absolutely positioned
      behind the word without escaping the rounded corners. */
  revealBox: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  revealGlow: {
    borderRadius: 10,
    bottom: 0,
    left: 0,
    opacity: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  revealOk: { color: '#5ee6a8' },
  revealLearned: { color: GOLD },
  /** Rises off a word the answer just made learned; centred over it. */
  learnedStar: {
    alignSelf: 'center',
    color: GOLD,
    fontSize: 18,
    fontWeight: '900',
    position: 'absolute',
    textShadowColor: 'rgba(255,182,39,0.6)',
    textShadowOffset: { height: 0, width: 0 },
    textShadowRadius: 6,
    top: 0,
  },
  revealOkLevel: { color: '#57b3f2' },
  revealAlmost: { color: '#f2c14e' },
  revealBad: { color: '#ff8b7a' },
  /** BIGGER AND BRIGHTER (Radek, 2026-12-01: "the translation underneath
      the subtitles … I almost don't see them"). Was 16pt regular at 70%
      over a moving video; now 18pt medium at 88%, still clearly under the
      26pt bold Spanish so the line it explains stays the louder one. The
      size estimate above (TRANSLATION_LINE_H, TRANSLATION_CHAR_W) moved
      with it, so a long cue still steps down a tier instead of clipping. */
  translation: {
    marginTop: 8,
    paddingHorizontal: 6,
    fontSize: 18,
    fontWeight: '500',
    lineHeight: 24,
    color: 'rgba(242,245,243,0.88)',
  },
});
