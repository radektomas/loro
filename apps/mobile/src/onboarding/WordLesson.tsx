import { useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  FadeInDown,
  FadeOut,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { ACCENT, MUTED, ON_ACCENT, TEXT, TextButton } from './chrome';
import { TINTS } from './art';
import { LESSON } from './copy';
import { CAP, Panel, Rise, SOFT, Say, SceneButton, SceneTitle, useScene } from './scene/Panel';
import { prime, useFootage } from './scene/Footage';
import { coverSize, videoRect, videoSize } from './scene/layout';
import type { Lesson } from './scene/moments';
import { usePlayerApi } from '../player/PlayerHost';
import { track } from '../platform/analytics';

/**
 * HOW IT WORKS, DONE INSTEAD OF SHOWN (Radek, 2026-10-27: "put there
 * clickable subtitles … he taps the word, sees the translation, taps save,
 * some animation that he saved it. Then on the next page the word will be
 * there as a blank … when he writes it right, animation, yay first word").
 *
 * Two screens, one word:
 *   1. TapWordStep  — a subtitle line, one word glowing. Any word shows its
 *      meaning on tap; the glowing one opens the save card, and Save flies
 *      the word into a Words counter.
 *   2. WordBackStep — a new line with that word as a gap and its meaning
 *      over it. They type it; right, and it turns green with a burst.
 *
 * This replaced the animated three-scene explainer (LoopStory) and the
 * looping typing mock: same two claims, now the user's own hands make them,
 * and it is the first moment of the onboarding that gives instead of asks.
 *
 * REAL FOOTAGE OF THEIR SHOW (Radek, 2026-12-29). Both lines are real ones
 * from the show they just picked, out of two different episodes
 * (scene/moments.ts), played on the app's own player (scene/Footage.tsx). The
 * first is heard to its end; in the second the word is heard into its
 * gap and the video stops for it to be typed, like every blank in the feed.
 * The win lets the line finish. Under the video lies
 * the episode's cover, moved in by the scene's Deck, and that is all there is
 * without a connection: the lesson still works.
 *
 * NOTHING IS EVER DRAWN OVER THE PLAYER. The saved word flies over the
 * covers, and the video only appears once it has landed.
 *
 * NOTHING IS PERSISTED. The word is not written to their Words: the copy says
 * "Saved" and never says "in your Words".
 *
 * Still scripted end to end: no feed, no SRS. The benched taste reel taught
 * that a path through the live feed breaks in a new way every run.
 */

/** Typed answers are graded the way the feed's blanks are, loosely: case,
    accents and stray spaces never cost the win. */
function norm(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** A word without the punctuation around it, which stays out of its pill. */
function parts(text: string): { core: string; tail: string } {
  const tail = /[^\p{L}]*$/u.exec(text)?.[0] ?? '';
  return { core: text.slice(0, text.length - tail.length), tail };
}

/** Longer lines are set a step smaller, so none takes three rows. */
const isLong = (m: Lesson['tap']) => m.words.map((x) => x.text).join(' ').length > 24;

/** The space the show's cover fills (scene/Deck.tsx). */
function CoverSpace({ height }: { height: number }) {
  const { size } = useScene();
  return <View style={{ height, marginBottom: size.compact ? 14 : 20 }} />;
}

/** The space the video fills. The player itself takes no touches, so this is
    what is tapped to hear the line again. */
function VideoSpace({ onPress, tight }: { onPress: () => void; tight?: boolean }) {
  const { size } = useScene();
  const { w, h } = videoSize(size);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={LESSON.replay}
      style={{ alignSelf: 'center', height: h, marginBottom: tight ? (size.compact ? 8 : 12) : size.compact ? 14 : 20, width: w }}
    />
  );
}

function Instruction({ children }: { children: string }) {
  const { size } = useScene();
  return (
    <Text {...CAP} style={[styles.title, size.compact && styles.titleCompact]}>
      {children}
    </Text>
  );
}

// ------------------------------------------------------------- 0. intro

/** What is about to happen, in three lines, so the two hands-on screens after
    it are met as a promise being kept, not a test sprung on them. */
export function LessonIntroStep({ lesson, next }: { lesson: Lesson; next: () => void }) {
  const { size } = useScene();
  const api = usePlayerApi();
  /** Their tap is what allows sound, so the clip starts inside it. */
  const start = () => {
    prime(api, lesson.tap);
    next();
  };
  return (
    <Panel>
      <CoverSpace height={coverSize(size).h} />
      {/* Loro stands on the foot of the picture. */}
      <Say i={1} line={LESSON.introLoro} height={74} style={styles.introSay} />
      <Rise i={2}>
        <SceneTitle>{LESSON.introTitle}</SceneTitle>
      </Rise>
      <Rise i={3} style={[styles.introSteps, size.compact && styles.introStepsCompact]}>
        {LESSON.introSteps.map((step) => (
          <View key={step.head}>
            <Text {...CAP} style={styles.introHead}>{step.head}</Text>
            <Text {...CAP} style={styles.introBody}>{step.body}</Text>
          </View>
        ))}
      </Rise>
      <Rise i={4} style={styles.footer}>
        <SceneButton label={LESSON.introCta} onPress={start} />
      </Rise>
    </Panel>
  );
}

// ------------------------------------------------------------- 1. tap it

/** Material Icons "bookmark" (Apache 2.0), 24-unit viewBox. */
const BOOKMARK = 'M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2z';

/** Where the saved chip ended up on screen: the word sets off from there on
    the next screen. */
const chipAt = { x: 0, y: 0 };

/**
 * NO APP CHROME AROUND THE LINE (Radek, 2026-10-27: the bordered box, the
 * red dot, "subtitles, like under every video" and "Words · 0" looked
 * cheap). The sentence sits big under the video and lights up word by word as
 * it is said; then the word glows. The meaning card rises under it; Save turns it into a saved chip.
 */
export function TapWordStep({ lesson, next, isCurrent }: { lesson: Lesson; next: () => void; isCurrent: boolean }) {
  const { size } = useScene();
  const api = usePlayerApi();
  const line = lesson.tap;
  const { said, held, hold, replay } = useFootage({
    moment: line,
    play: isCurrent,
    stop: line.to,
    rect: videoRect(size),
    leaving: !isCurrent,
  });
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<'tap' | 'sheet' | 'saved'>('tap');
  /** A non-target word whose meaning is showing. */
  const [peek, setPeek] = useState<number | null>(null);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
  }, []);

  /** The glow on the target, breathing while it waits to be tapped. */
  const glow = useSharedValue(0);
  useEffect(() => {
    if (!isCurrent || !held || phase !== 'tap' || reduced) {
      glow.value = withTiming(0, { duration: 200 });
      return;
    }
    glow.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 850, easing: Easing.inOut(Easing.sin) }),
        withTiming(0.2, { duration: 850, easing: Easing.inOut(Easing.sin) })
      ),
      -1,
      false
    );
  }, [isCurrent, held, phase, reduced, glow]);
  const glowStyle = useAnimatedStyle(() => ({
    opacity: 0.25 + glow.value * 0.75,
    transform: [{ scale: 1 + glow.value * 0.06 }],
  }));

  const tapWord = (i: number) => {
    // A tapped word pauses the video, as it does in the feed.
    hold();
    if (i === line.target) {
      if (phase !== 'tap') return;
      setPeek(null);
      setPhase('sheet');
      return;
    }
    setPeek(i);
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = setTimeout(() => setPeek(null), 1600);
  };

  const save = () => {
    if (phase !== 'sheet') return;
    setPhase('saved');
    track('lesson_word_saved', { word: lesson.word });
  };
  const again = () => {
    replay();
    api.unmute();
  };
  /** The next clip loads while the word is on its way to it. */
  const go = () => {
    hold();
    api.warm(lesson.back.youtubeId, lesson.back.from);
    next();
  };

  const waiting = phase === 'sheet' ? LESSON.saveWaiting : LESSON.tapWaiting;
  return (
    <Panel>
      <VideoSpace onPress={again} />
      <Rise i={1}>
        <Instruction>{LESSON.tapTitle}</Instruction>
      </Rise>
      <Rise i={2} style={[styles.line, size.compact && styles.lineCompact]}>
        {line.words.map((w, i) => (
          <Pressable key={i} onPress={() => tapWord(i)} hitSlop={8} accessibilityRole="button" accessibilityLabel={w.text}>
            <LessonWord
              text={w.text}
              lit={held || said > i}
              small={isLong(line)}
              pill={i !== line.target ? null : phase !== 'tap' ? 'solid' : held ? 'glow' : null}
              glowStyle={glowStyle}
            />
            {peek === i && (
              <Animated.Text {...CAP} entering={FadeIn.duration(140)} exiting={FadeOut.duration(140)} style={styles.peek} numberOfLines={1}>
                {w.gloss}
              </Animated.Text>
            )}
          </Pressable>
        ))}
      </Rise>
      <Rise i={3}>
        <Text {...CAP} style={[styles.under, size.compact && styles.underCompact]}>
          {phase === 'tap' ? ' ' : line.en}
        </Text>
      </Rise>

      {/* The meaning card, then the chip it becomes. */}
      {phase === 'sheet' && (
        <Animated.View
          entering={FadeInDown.duration(320)}
          exiting={FadeOut.duration(160)}
          style={[styles.sheet, size.compact && styles.sheetCompact]}
        >
          <View style={styles.sheetHead}>
            <Text {...CAP} style={styles.sheetWord}>{lesson.word}</Text>
            <Text {...CAP} style={styles.sheetGloss}>{lesson.gloss}</Text>
          </View>
          <Pressable onPress={save} accessibilityRole="button" style={({ pressed }) => [styles.saveButton, pressed && { opacity: 0.85 }]}>
            <Svg width={18} height={18} viewBox="0 0 24 24">
              <Path d={BOOKMARK} fill={ON_ACCENT} />
            </Svg>
            <Text {...CAP} style={styles.saveText}>{LESSON.save}</Text>
          </Pressable>
        </Animated.View>
      )}
      {phase === 'saved' && <SavedChip lesson={lesson} />}
      <Rise i={4} style={styles.footer}>
        <SceneButton label={phase === 'saved' ? LESSON.tapCta : waiting} onPress={go} disabled={phase !== 'saved'} />
      </Rise>
    </Panel>
  );
}

/**
 * THE SAVED MOMENT, QUIETLY (Radek, 2026-10-27: the chip springing in with
 * confetti "seems super cheap"). The card is gone; the chip rises a few
 * points into place on one ease-out curve, the bookmark fills, and a single
 * soft ring of mint widens behind it and fades. No bounce, no confetti.
 */
function SavedChip({ lesson }: { lesson: Lesson }) {
  const { size } = useScene();
  const seat = useRef<View>(null);
  useEffect(() => {
    // Once it has settled; nothing on this screen moves after that.
    const timer = setTimeout(() => {
      seat.current?.measureInWindow((x, y, width, height) => {
        chipAt.x = x + width * 0.25;
        chipAt.y = y + height / 2;
      });
    }, 650);
    return () => clearTimeout(timer);
  }, []);
  const reduced = useReducedMotion();
  const t = useSharedValue(reduced ? 1 : 0);
  const ring = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) return;
    t.value = withDelay(120, withTiming(1, { duration: 420, easing: Easing.bezier(0.22, 1, 0.36, 1) }));
    ring.value = withDelay(260, withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) }));
  }, [reduced, t, ring]);
  const chip = useAnimatedStyle(() => ({ opacity: t.value, transform: [{ translateY: (1 - t.value) * 10 }] }));
  const fill = useAnimatedStyle(() => ({ opacity: interpolate(t.value, [0.5, 1], [0, 1], Extrapolation.CLAMP) }));
  const ringStyle = useAnimatedStyle(() => ({
    opacity: ring.value > 0 && ring.value < 1 ? interpolate(ring.value, [0, 0.15, 1], [0, 0.5, 0]) : 0,
    transform: [{ scaleX: 1 + ring.value * 0.12 }, { scaleY: 1 + ring.value * 0.45 }],
  }));
  const after = useAnimatedStyle(() => ({ opacity: interpolate(t.value, [0.6, 1], [0, 1], Extrapolation.CLAMP) }));
  return (
    <View style={[styles.savedSeat, size.compact && styles.savedSeatCompact]}>
      <View ref={seat} collapsable={false}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.savedRing, ringStyle]} />
        <Animated.View style={[styles.savedChip, chip]}>
          <View>
            <Svg width={18} height={18} viewBox="0 0 24 24">
              <Path d={BOOKMARK} fill="none" stroke={ACCENT} strokeWidth={2} />
            </Svg>
            <Animated.View style={[StyleSheet.absoluteFill, fill]}>
              <Svg width={18} height={18} viewBox="0 0 24 24">
                <Path d={BOOKMARK} fill={ACCENT} />
              </Svg>
            </Animated.View>
          </View>
          <Text {...CAP} style={styles.savedWord}>{lesson.word}</Text>
          <Text {...CAP} style={styles.savedGloss}>{lesson.gloss}</Text>
          <View style={styles.savedTag}>
            <Text {...CAP} style={styles.savedTagText}>{LESSON.saved}</Text>
          </View>
        </Animated.View>
      </View>
      <Animated.Text {...CAP} style={[styles.after, after]}>{LESSON.savedBody}</Animated.Text>
    </View>
  );
}

/** One word of a lesson line: lights up when it is said; the lesson's word
    can wear a breathing mint glow (waiting) or a solid mint pill (saved). */
function LessonWord({
  text,
  lit,
  small,
  pill = null,
  glowStyle,
}: {
  text: string;
  lit: boolean;
  small: boolean;
  pill?: 'glow' | 'solid' | null;
  glowStyle?: object;
}) {
  const { size } = useScene();
  const face = wordFace(small, size.compact);
  const { core, tail } = pill ? parts(text) : { core: text, tail: '' };
  const o = useSharedValue(lit ? 1 : 0.3);
  useEffect(() => {
    o.value = withTiming(lit ? 1 : 0.3, { duration: 160 });
  }, [lit, o]);
  const ink = useAnimatedStyle(() => ({ opacity: o.value }));
  return (
    <Animated.View style={[styles.keep, ink]}>
      <View>
        {pill === 'glow' && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.targetGlow, glowStyle]} />}
        {pill === 'solid' && <Animated.View entering={FadeIn.duration(200)} pointerEvents="none" style={[StyleSheet.absoluteFill, styles.targetSolid]} />}
        <Text
          {...CAP}
          style={[
            styles.lineWord,
            face,
            tail !== '' && styles.lineCore,
            pill === 'glow' && styles.lineWordTarget,
            pill === 'solid' && styles.lineWordOnPill,
          ]}
        >
          {core}
        </Text>
      </View>
      {tail !== '' && <Text {...CAP} style={[styles.lineWord, face, styles.lineTail]}>{tail}</Text>}
    </Animated.View>
  );
}

function wordFace(small: boolean, compact: boolean) {
  if (compact) return small ? styles.word23 : styles.word27;
  return small ? styles.word27 : styles.word31;
}

// -------------------------------------------------------- 2. it comes back

/** The saved word's trip: it waits, rides over the rushing videos, and drops
    into the gap. The video starts once it has landed, and the keyboard comes
    up when the video stops, right after the word was heard. */
const FLY = { lift: 120, over: 760, hold: 180, drop: 620 };
const LANDED_MS = FLY.lift + FLY.over + FLY.hold + FLY.drop - 70;

export function WordBackStep({ lesson, next, isCurrent }: { lesson: Lesson; next: () => void; isCurrent: boolean }) {
  const reduced = useReducedMotion();
  const { size } = useScene();
  const api = usePlayerApi();
  const heard = lesson.back;
  const box = videoRect(size);
  /** The word is in its gap: the video may show itself. */
  const [flown, setFlown] = useState(false);
  const { seen, said, held, replay, finish } = useFootage({
    moment: heard,
    play: isCurrent && flown,
    stop: lesson.heard,
    rect: box,
    leaving: !isCurrent,
  });
  const input = useRef<TextInput>(null);
  const [typed, setTyped] = useState('');
  const [tries, setTries] = useState(0);
  const [won, setWon] = useState<null | { revealed: boolean }>(null);
  /** Loro and the badge arrive once the letters have had their moment. */
  const [cheered, setCheered] = useState(false);
  const answer = lesson.word;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  /** The gap's place on screen, added up from its parents. */
  const [line, setLine] = useState({ x: 0, y: 0 });
  const [keep, setKeep] = useState({ x: 0, y: 0 });
  const [cells, setCells] = useState({ x: 0, y: 0, width: 0, height: 0 });
  const gapX = line.x + keep.x + cells.x + cells.width / 2;
  const gapY = line.y + keep.y + cells.y + cells.height / 2;

  const fly = { x: useSharedValue(0), y: useSharedValue(0), s: useSharedValue(1), o: useSharedValue(0) };
  const gapShown = useSharedValue(1);
  useEffect(() => {
    if (!isCurrent || won) {
      if (!isCurrent) {
        input.current?.blur();
        fly.o.value = withTiming(0, { duration: 120 });
        setFlown(false);
      }
      return;
    }
    if (flown) return;
    if (reduced) {
      const t = setTimeout(() => setFlown(true), 480);
      return () => clearTimeout(t);
    }
    // First arrival, or back again before the word was typed.
    const from = { x: chipAt.x || size.width / 2, y: chipAt.y || size.height * 0.62 };
    const overY = box.top + box.height / 2;
    const out = Easing.bezier(0.4, 0, 0.1, 1);
    const into = Easing.bezier(0.5, 0, 0.1, 1);
    const trip = (start: number, over: number, end: number) =>
      withSequence(
        withTiming(start, { duration: 0 }),
        withDelay(FLY.lift, withTiming(over, { duration: FLY.over, easing: out })),
        withDelay(FLY.hold, withTiming(end, { duration: FLY.drop, easing: into }))
      );
    fly.x.value = trip(from.x, size.width / 2, gapX);
    fly.y.value = trip(from.y, overY, gapY);
    fly.s.value = trip(0.62, 1.15, 1);
    fly.o.value = withSequence(
      withTiming(1, { duration: FLY.lift }),
      withDelay(LANDED_MS - FLY.lift + 70, withTiming(0, { duration: 180 }))
    );
    gapShown.value = withSequence(withTiming(0, { duration: 0 }), withDelay(LANDED_MS, withTiming(1, { duration: 120 })));
    const t = setTimeout(() => setFlown(true), LANDED_MS + 60);
    return () => clearTimeout(t);
    // The layout is measured before anyone gets here, and a trip in progress
    // must not start over because a number changed under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCurrent, won, reduced]);
  /** The word was heard and the video stopped: their turn. */
  useEffect(() => {
    if (isCurrent && held && !won) input.current?.focus();
  }, [isCurrent, held, won]);
  const flyStyle = useAnimatedStyle(() => ({
    opacity: fly.o.value,
    transform: [{ translateX: fly.x.value - FLY_W / 2 }, { translateY: fly.y.value - FLY_H / 2 }, { scale: fly.s.value }],
  }));
  const gapStyle = useAnimatedStyle(() => ({ opacity: gapShown.value }));

  const shake = useSharedValue(0);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));
  const wrong = useSharedValue(0);
  /** The win, in order: the letters turn mint in a wave, the gap becomes
      a solid pill, one ring widens behind it, then Loro answers. */
  const wave = useSharedValue(0);
  const pill = useSharedValue(0);
  const ring = useSharedValue(0);
  const pillStyle = useAnimatedStyle(() => ({ opacity: pill.value, transform: [{ scale: 0.92 + pill.value * 0.08 }] }));
  const ringStyle = useAnimatedStyle(() => ({
    opacity: ring.value > 0 && ring.value < 1 ? interpolate(ring.value, [0, 0.15, 1], [0, 0.6, 0]) : 0,
    transform: [{ scaleX: 1 + ring.value * 0.25 }, { scaleY: 1 + ring.value * 0.6 }],
  }));
  const win = (revealed: boolean) => {
    Keyboard.dismiss();
    setTyped(answer);
    setWon({ revealed });
    // The line goes on, and the word is heard.
    finish();
    track('lesson_word_back', { correct: !revealed, tries: tries + 1, revealed });
    if (reduced) {
      wave.value = 1;
      pill.value = 1;
      setCheered(true);
      return;
    }
    wave.value = withTiming(1, { duration: 600, easing: Easing.linear });
    pill.value = withDelay(560, withTiming(1, { duration: 260, easing: Easing.out(Easing.cubic) }));
    ring.value = withDelay(700, withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) }));
    timers.current.push(setTimeout(() => setCheered(true), 850));
  };

  const check = (word: string) => {
    if (won || !word) return;
    if (norm(word) === answer) {
      win(false);
      return;
    }
    setTries((n) => n + 1);
    wrong.value = 1;
    wrong.value = withTiming(0, { duration: 700 });
    if (!reduced) {
      shake.value = withSequence(
        withTiming(-8, { duration: 50 }),
        withTiming(8, { duration: 60 }),
        withTiming(-5, { duration: 60 }),
        withTiming(0, { duration: 60 })
      );
    }
    // The wrong word is seen, then cleared for another go.
    timers.current.push(setTimeout(() => setTyped((now) => (now === word ? '' : now)), 650));
  };
  /** It checks itself on the last letter, so there is no button to find. */
  const type = (text: string) => {
    const word = text.toLowerCase().replace(/[^a-záéíóúüñ]/g, '').slice(0, answer.length);
    setTyped(word);
    if (word.length === answer.length && word !== typed) check(word);
  };

  const letters = answer.split('');
  const shown = won ? answer : typed;
  const small = isLong(heard);
  const face = wordFace(small, size.compact);
  const spoken = (from: number, to: number) =>
    heard.words.slice(from, to).map((w, n) => (
      <LessonWord key={from + n} text={w.text} lit={held || !!won || said > from + n} small={small} />
    ));
  return (
    <Panel>
      <VideoSpace
        tight
        onPress={() => {
          if (!flown) return;
          replay();
          api.unmute();
        }}
      />
      <Rise i={1}>
        <Instruction>{cheered ? LESSON.wonTitle : held && !seen ? LESSON.backTitleSilent : LESSON.backTitle}</Instruction>
      </Rise>
      <Rise
        i={2}
        style={[styles.line, styles.lineBack, size.compact && styles.lineBackCompact]}
        onLayout={(e) => setLine({ x: e.nativeEvent.layout.x, y: e.nativeEvent.layout.y })}
      >
        {spoken(0, heard.target)}
        {/* The gap and its punctuation never part. */}
        <View
          style={styles.keep}
          onLayout={(e) => setKeep({ x: e.nativeEvent.layout.x, y: e.nativeEvent.layout.y })}
        >
          <Animated.View
            style={[styles.gap, shakeStyle, gapStyle]}
            onLayout={(e) => setCells(e.nativeEvent.layout)}
          >
            <Text {...CAP} style={[styles.gapGloss, won && styles.gapGlossWon]}>{lesson.gloss}</Text>
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.gapRing, ringStyle]} />
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.gapPill, pillStyle]} />
            <View style={styles.cells}>
              {letters.map((_, i) => (
                <Cell
                  key={i}
                  index={i}
                  total={letters.length}
                  letter={shown[i] ?? ''}
                  next={!won && i === typed.length}
                  wave={wave}
                  pill={pill}
                  wrong={wrong}
                  face={face}
                />
              ))}
            </View>
            {/* The real field lies over the gap, all but invisible: the
                letters are drawn in the cells. */}
            <TextInput
              ref={input}
              value={typed}
              editable={!won}
              onChangeText={type}
              onSubmitEditing={() => check(typed)}
              accessibilityLabel={`${LESSON.inputLabel} ${lesson.gloss}`}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="off"
              returnKeyType="done"
              submitBehavior="submit"
              caretHidden
              style={styles.field}
            />
          </Animated.View>
          <Text {...CAP} style={[styles.lineWord, face, styles.lineTail]}>{parts(heard.words[heard.target].text).tail}</Text>
        </View>
        {spoken(heard.target + 1, heard.words.length)}
      </Rise>
      <Rise i={3}>
        <Text {...CAP} style={[styles.under, size.compact && styles.underCompact]}>{heard.en}</Text>
      </Rise>

      {!won && tries > 0 && (
        <Animated.View entering={FadeIn.duration(300)} style={styles.helpRow}>
          <Text {...CAP} style={styles.helpText}>
            {LESSON.hintPrefix} <Text style={styles.helpStrong}>{answer[0]}</Text>.
          </Text>
          <TextButton label={LESSON.reveal} onPress={() => win(true)} />
        </Animated.View>
      )}
      {won && cheered && (
        <>
          <Say line={won.revealed ? LESSON.wonLoroRevealed : LESSON.wonLoro} style={styles.wonSay} />
          <Rise i={3} style={styles.badge}>
            <View style={styles.badgeDisc}>
              <Text allowFontScaling={false} style={styles.badgeTick}>✓</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text {...CAP} style={styles.badgeHead}>{LESSON.badgeHead}</Text>
              <Text {...CAP} style={styles.badgeSub}>
                <Text style={styles.badgeWord}>{lesson.word}</Text> · {lesson.gloss}
              </Text>
            </View>
          </Rise>
        </>
      )}
      <Rise i={4} style={styles.footer}>
        <SceneButton label={won ? LESSON.backCta : LESSON.backWaiting} onPress={next} disabled={!cheered} />
      </Rise>

      <Animated.View pointerEvents="none" style={[styles.fly, flyStyle]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Text allowFontScaling={false} style={styles.flyText}>{lesson.word}</Text>
      </Animated.View>
    </Panel>
  );
}

/** One letter cell of the gap: the letter typed so far over a dash. On a
    win, the letters lift and turn mint one after another (`wave`), then sit
    dark on the solid pill (`pill`) as the dashes go. */
function Cell({
  index,
  total,
  letter,
  next,
  wave,
  pill,
  wrong,
  face,
}: {
  index: number;
  total: number;
  letter: string;
  /** The one being typed: its dash is brighter. */
  next: boolean;
  wave: SharedValue<number>;
  pill: SharedValue<number>;
  wrong: SharedValue<number>;
  /** The line's own size, so typed letters stand on its baseline. */
  face: { fontSize: number; lineHeight: number };
}) {
  const ink = useAnimatedStyle(() => {
    const local = Math.min(1, Math.max(0, wave.value * total - index));
    const lit = local > 0 ? 1 : 0;
    return {
      color: pill.value > 0.5 ? ON_ACCENT : lit ? ACCENT : TEXT,
      transform: [{ translateY: -Math.sin(local * Math.PI) * 8 }],
    };
  });
  const dash = useAnimatedStyle(() => ({
    backgroundColor: wave.value > 0 ? ACCENT : wrong.value > 0.01 ? TINTS.rose : next ? ACCENT : 'rgba(94,230,168,0.45)',
    opacity: 1 - pill.value,
  }));
  return (
    <View style={[styles.cell, { width: face.fontSize * 0.66 }]}>
      <Animated.Text {...CAP} style={[styles.cellLetter, { fontSize: face.fontSize, lineHeight: face.lineHeight, minHeight: face.lineHeight }, ink]}>{letter}</Animated.Text>
      <Animated.View style={[styles.cellDash, dash]} />
    </View>
  );
}

/** The flying word's pill, fixed so it can be placed by its middle. */
const FLY_W = 134;
const FLY_H = 42;

const styles = StyleSheet.create({
  introSay: { marginBottom: 12, marginTop: -30 },
  introSteps: { gap: 14, marginTop: 16 },
  introStepsCompact: { gap: 8, marginTop: 12 },
  introHead: { color: TEXT, fontSize: 19, fontWeight: '800', letterSpacing: -0.3 },
  introBody: { color: MUTED, fontSize: 16, lineHeight: 22 },

  footer: { marginTop: 'auto', paddingTop: 14 },

  /** The instruction: a notch quieter than a screen title, so the Spanish
      line below is the loudest thing on screen and never mistaken for it. */
  title: { color: 'rgba(242,245,243,0.85)', fontSize: 21, fontWeight: '700', letterSpacing: -0.3, lineHeight: 26 },
  titleCompact: { fontSize: 19, lineHeight: 24 },
  line: {
    alignItems: 'flex-end',
    columnGap: 3,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginTop: 30,
    rowGap: 14,
  },
  lineCompact: { marginTop: 14 },
  /** Tight, because the keyboard is up. */
  lineBack: { marginTop: 6, rowGap: 7 },
  lineBackCompact: { marginTop: 2, rowGap: 5 },
  lineWord: { color: TEXT, fontWeight: '800', letterSpacing: -0.6, paddingHorizontal: 5 },
  word31: { fontSize: 31, lineHeight: 42 },
  word27: { fontSize: 27, lineHeight: 38 },
  word23: { fontSize: 23, lineHeight: 32, paddingHorizontal: 4 },
  lineCore: { paddingRight: 3 },
  lineWordTarget: { color: ACCENT },
  lineWordOnPill: { color: ON_ACCENT },
  lineTail: { paddingLeft: 0 },
  targetGlow: {
    backgroundColor: 'rgba(94,230,168,0.14)',
    borderColor: 'rgba(94,230,168,0.75)',
    borderRadius: 12,
    borderWidth: 1.5,
  },
  targetSolid: { backgroundColor: ACCENT, borderRadius: 12 },
  peek: { alignSelf: 'center', color: ACCENT, fontSize: 15, fontWeight: '800', position: 'absolute', top: -20 },
  under: { color: MUTED, fontSize: 16, fontWeight: '500', marginTop: 12, textAlign: 'center' },
  underCompact: { marginTop: 8 },

  sheet: { backgroundColor: SOFT, borderRadius: 26, marginTop: 22, padding: 18 },
  sheetCompact: { borderRadius: 22, marginTop: 12, paddingHorizontal: 16, paddingVertical: 12 },
  sheetHead: { alignItems: 'baseline', flexDirection: 'row', gap: 12 },
  sheetWord: { color: TEXT, fontSize: 30, fontWeight: '800', letterSpacing: -0.6 },
  sheetGloss: { color: ACCENT, fontSize: 19, fontWeight: '700' },
  saveButton: {
    alignItems: 'center',
    backgroundColor: ACCENT,
    borderRadius: 16,
    flexDirection: 'row',
    gap: 8,
    height: 50,
    justifyContent: 'center',
    marginTop: 14,
  },
  saveText: { color: ON_ACCENT, fontSize: 17, fontWeight: '800' },

  savedSeat: { alignItems: 'center', marginTop: 28 },
  savedSeatCompact: { marginTop: 14 },
  savedChip: {
    alignItems: 'center',
    backgroundColor: 'rgba(94,230,168,0.15)',
    borderRadius: 999,
    flexDirection: 'row',
    gap: 8,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 6,
  },
  savedRing: { borderColor: ACCENT, borderRadius: 999, borderWidth: 1.5 },
  savedWord: { color: TEXT, fontSize: 18, fontWeight: '800' },
  savedGloss: { color: MUTED, fontSize: 16, fontWeight: '600' },
  savedTag: { backgroundColor: ACCENT, borderRadius: 999, marginLeft: 4, paddingHorizontal: 12, paddingVertical: 6 },
  savedTagText: { color: ON_ACCENT, fontSize: 14, fontWeight: '800' },
  after: { color: MUTED, fontSize: 16, lineHeight: 22, marginTop: 14, maxWidth: 300, textAlign: 'center' },

  keep: { alignItems: 'flex-end', flexDirection: 'row' },
  gap: { alignItems: 'center', marginLeft: 4 },
  gapGloss: { color: ACCENT, fontSize: 15, fontWeight: '700', lineHeight: 20 },
  gapGlossWon: { opacity: 0.8 },
  /** The dashes hang under the line, so the letters stand on it. */
  cells: { flexDirection: 'row', gap: 3, marginBottom: -3, paddingHorizontal: 5 },
  cell: { alignItems: 'center' },
  cellLetter: { color: TEXT, fontWeight: '800' },
  cellDash: { alignSelf: 'stretch', borderRadius: 2, height: 3, marginHorizontal: 1 },
  /** The pill and the ring cover the cells, not the meaning over them. */
  gapPill: { backgroundColor: ACCENT, borderRadius: 12, top: 20 },
  gapRing: { borderColor: ACCENT, borderRadius: 12, borderWidth: 1.5, top: 20 },
  /** Above 1% opaque, or iOS would not let it be tapped. */
  field: { bottom: 0, color: 'transparent', left: 0, opacity: 0.02, position: 'absolute', right: 0, top: 0 },

  helpRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  helpText: { color: MUTED, flex: 1, fontSize: 16 },
  helpStrong: { color: ACCENT, fontWeight: '800' },

  wonSay: { marginBottom: 12, marginTop: 14 },
  badge: {
    alignItems: 'center',
    backgroundColor: 'rgba(94,230,168,0.13)',
    borderRadius: 20,
    flexDirection: 'row',
    gap: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  badgeDisc: { alignItems: 'center', backgroundColor: ACCENT, borderRadius: 999, height: 34, justifyContent: 'center', width: 34 },
  badgeTick: { color: ON_ACCENT, fontSize: 17, fontWeight: '900' },
  badgeHead: { color: TEXT, fontSize: 17, fontWeight: '800', letterSpacing: -0.2 },
  badgeSub: { color: MUTED, fontSize: 16, marginTop: 1 },
  badgeWord: { color: ACCENT, fontWeight: '800' },

  fly: {
    alignItems: 'center',
    backgroundColor: ACCENT,
    borderRadius: 12,
    height: FLY_H,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    top: 0,
    width: FLY_W,
  },
  flyText: { color: ON_ACCENT, fontSize: 30, fontWeight: '800', letterSpacing: -0.6 },
});
