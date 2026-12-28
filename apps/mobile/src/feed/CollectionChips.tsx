import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { findCollection } from '@loro/core/collections';
import { cleanWord } from '@loro/core/dictionary';
import { subscribeToDayDone } from './dayDone';
import { subscribeToWordLearned } from './wordLearned';
import { subscribeToTripMoment } from './tripMoments';
import { wordsBackTomorrow } from '../platform/notifications';

/**
 * THE SHELF PILL: the strip between the status bar and the video, saying what
 * is on ("Reels", "Peppa Pig · 3/25", "Caso Cerrado · 2 of 5"). A tap opens
 * the shows screen (ShowsHome.tsx), which replaced the menu that used to
 * hang under it (Radek, 2026-12-28: the shows are the centre now, and nobody
 * found them in there).
 */
export const CHIP_ROW_H = 44;

export function CollectionPill({
  selected,
  detail,
  topInset,
  onPress,
  onRefresh,
  refreshing = false,
  today,
}: {
  /** Today's correct answers against the plan's goal — the dots. */
  today?: { count: number; goal: number };
  selected: string;
  /** "3/25" on an episode shelf — where you are in the list. */
  detail?: string;
  topInset: number;
  onPress: () => void;
  /** The reels shelf only: a fresh order on demand (FeedScreen refreshFeed). */
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const label = findCollection(selected).label;
  /**
   * THE PILL SAYS WHAT IS HAPPENING (Radek, 2026-10-06: the pull is gone,
   * the button stays, with "some loading animation that the feed is
   * refreshing so user knows"). While the new order is built the pill turns
   * mint and reads "Refreshing" over three breathing dots; when it lands it
   * says "New reels ready" for a moment, then goes back to "Reels". Each
   * change cross-fades. The ↻ spins the whole time.
   */
  const [justDone, setJustDone] = useState(false);
  const wasRefreshing = useRef(refreshing);
  useEffect(() => {
    if (wasRefreshing.current && !refreshing) {
      setJustDone(true);
      const t = setTimeout(() => setJustDone(false), 1600);
      wasRefreshing.current = refreshing;
      return () => clearTimeout(t);
    }
    wasRefreshing.current = refreshing;
  }, [refreshing]);
  const mode: 'idle' | 'busy' | 'done' = refreshing ? 'busy' : justDone ? 'done' : 'idle';
  const fade = useRef(new Animated.Value(1)).current;
  const firstMode = useRef(true);
  useEffect(() => {
    if (firstMode.current) {
      firstMode.current = false;
      return;
    }
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [mode, fade]);
  /** One full turn per refresh: it spins while the new order is built. */
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!refreshing) return;
    spin.setValue(0);
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 700, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [refreshing, spin]);
  /**
   * While a win plays in the strip (DayDots), the shelf pill steps aside so
   * the win can use the strip's width: "¡Llegaste! · Buenos Aires" does not
   * fit beside "Reels".
   */
  const [stripBusy, setStripBusy] = useState(false);
  const shelfShown = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.timing(shelfShown, {
      toValue: stripBusy ? 0 : 1,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [stripBusy, shelfShown]);
  return (
    <View style={[styles.strip, { paddingTop: topInset, height: topInset + CHIP_ROW_H }]}>
      <Animated.View style={{ opacity: shelfShown }} pointerEvents={stripBusy ? 'none' : 'auto'}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`Watching ${label}${detail ? `, episode ${detail}` : ''}. Change what to watch`}
        hitSlop={8}
        style={({ pressed }) => [styles.pill, mode !== 'idle' && styles.pillBusy, pressed && styles.pressed]}
      >
        <Animated.View style={[styles.pillInner, { opacity: fade }]}>
          {mode === 'busy' ? (
            <>
              <Text style={[styles.pillText, styles.pillTextBusy]}>Refreshing</Text>
              <LoadingDots />
            </>
          ) : mode === 'done' ? (
            <Text style={[styles.pillText, styles.pillTextBusy]}>New reels ready</Text>
          ) : (
            <>
              <Text style={styles.pillText}>{label}</Text>
              {detail && <Text style={styles.pillDetail}>· {detail}</Text>}
              <Text style={styles.pillChevron}>▾</Text>
            </>
          )}
        </Animated.View>
      </Pressable>
      </Animated.View>
      {today && <DayDots count={today.count} goal={today.goal} topInset={topInset} onBusy={setStripBusy} />}
      {/* REFRESH (Radek, 2026-10-06: "a possibility to refresh the feed").
          In the top strip, never over the player: a pull on the list itself
          moves the slides but not the YouTube player above them. */}
      {onRefresh && (
        <Pressable
          onPress={onRefresh}
          disabled={refreshing}
          accessibilityRole="button"
          accessibilityLabel="New videos"
          accessibilityHint="Shuffles in videos you have not seen yet"
          hitSlop={10}
          style={({ pressed }) => [
            styles.refresh,
            { top: topInset + (CHIP_ROW_H - 34) / 2 },
            refreshing && styles.refreshBusy,
            pressed && styles.pressed,
          ]}
        >
          <Animated.Text
            style={[
              styles.refreshGlyph,
              refreshing && styles.refreshGlyphBusy,
              { transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] },
            ]}
          >
            ↻
          </Animated.Text>
        </Pressable>
      )}
    </View>
  );
}

/** Each dot's brightness through one beat: they light up left to right. */
const DOT_WAVE = [
  [1, 0.3, 0.3, 1],
  [0.3, 1, 0.3, 0.3],
  [0.3, 0.3, 1, 0.3],
];

/** Three dots breathing in turn: the pill's "still working". */
function LoadingDots() {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(t, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [t]);
  return (
    <View style={styles.loadingDots}>
      {DOT_WAVE.map((outputRange, i) => (
        <Animated.View
          key={i}
          style={[styles.loadingDot, { opacity: t.interpolate({ inputRange: [0, 1 / 3, 2 / 3, 1], outputRange }) }]}
        />
      ))}
    </View>
  );
}

/**
 * TODAY, IN THE FEED (Radek, 2026-10-06: "small dots filling up ... next to
 * the pills"). The daily goal lives on Progress, but the feed is where the
 * words come right, so it fills here too: one dot per word of the plan's
 * goal (3, 5 or 10), each popping mint as an answer lands. Full, they all
 * glow — the session has its finish line. Read-only, like the ring it
 * mirrors (Journal DayCoin).
 *
 * THE DAY-DONE MOMENT LIVES HERE NOW (Radek, 2026-11-03: "put away the día
 * hecho modal and make it lighter, playing with the filling dots up left").
 * It used to be a card that paused the video; now the raise from dayDone.ts
 * runs a wave through the dots, the dots hand over to a small mint
 * "¡Día hecho!" pill for a moment, and the dots come back lit. All of it in
 * the strip above the player, so the video never stops.
 */
const WAVE_STEP_MS = 70;
const CHEER_HOLD_MS = 2200;
const LEARNED_HOLD_MS = 2000;
/** The tomorrow pill has a sentence to read, not a word. */
const TOMORROW_HOLD_MS = 2800;

type Cheer = { id: number } & (
  | { kind: 'day' }
  | { kind: 'learned'; word: string }
  /** A trip step (tripMoments: the first word saved, one word to the next city, or arrived). */
  | { kind: 'trip'; lead: string; rest: string }
  /** Right after the day: how many words come back by tomorrow's reminder
      (Radek, 2026-11-18). Tomorrow's notification names the same number. */
  | { kind: 'tomorrow'; n: number }
);

/** "3 of your words come back" / "1 of your words comes back". */
function tomorrowRest(n: number): string {
  return n === 1 ? '1 of your words comes back' : `${n} of your words come back`;
}

function DayDots({
  count,
  goal,
  topInset,
  onBusy,
}: {
  count: number;
  goal: number;
  topInset: number;
  /** A win is playing: the shelf pill steps aside for it. */
  onBusy: (busy: boolean) => void;
}) {
  const n = Math.max(1, Math.min(10, goal));
  const filled = Math.min(n, count);
  const done = count >= goal;
  const pop = useRef(new Animated.Value(1)).current;
  const last = useRef(filled);
  useEffect(() => {
    if (filled > last.current) {
      pop.setValue(0);
      Animated.spring(pop, { toValue: 1, friction: 4, tension: 180, useNativeDriver: true }).start();
    }
    last.current = filled;
  }, [filled, pop]);

  /** One value per dot for the wave, and one for the dots → pill hand-over. */
  const wave = useRef(Array.from({ length: 10 }, () => new Animated.Value(0))).current;
  const cheer = useRef(new Animated.Value(0)).current;
  /**
   * The strip's wins, one at a time: the day done, and since 2026-11-03 a
   * word learned ("★ playa · learned", Radek's "A"). The answer that makes a
   * word learned can also finish the day, so they queue rather than fight.
   */
  const [queue, setQueue] = useState<Cheer[]>([]);
  const nextId = useRef(0);
  useEffect(
    () =>
      subscribeToDayDone(() => {
        // The day ends pointing at tomorrow: the words the schedule brings
        // back by the reminder (platform/notifications wordsBackTomorrow).
        const back = wordsBackTomorrow();
        setQueue((q) => [
          ...q,
          { id: nextId.current++, kind: 'day' },
          ...(back > 0 ? [{ id: nextId.current++, kind: 'tomorrow' as const, n: back }] : []),
        ]);
      }),
    []
  );
  useEffect(
    () =>
      subscribeToWordLearned((raise) =>
        setQueue((q) => [...q, { id: nextId.current++, kind: 'learned', word: cleanWord(raise.text) }])
      ),
    []
  );
  // Every trip moment plays here, top left, the video playing on (Radek,
  // 2026-11-03 for "one word to" and "arrived"; 2026-12-07 for the first
  // save too: "on the top left not to disturb but still you can see").
  // Nothing rises out of the Words tab in the feed any more.
  useEffect(
    () =>
      subscribeToTripMoment((m) => {
        const cheer: Cheer =
          m.kind === 'arrived'
            ? { id: nextId.current++, kind: 'trip', lead: '¡Llegaste!', rest: ` · ${m.word}` }
            : m.kind === 'firstSave'
              ? { id: nextId.current++, kind: 'trip', lead: m.word, rest: ' · your first word' }
              : { id: nextId.current++, kind: 'trip', lead: m.word, rest: '' };
        setQueue((q) => [...q, cheer]);
      }),
    []
  );
  const current = queue[0] ?? null;
  const busy = current !== null;
  useEffect(() => onBusy(busy), [busy, onBusy]);
  useEffect(() => {
    if (!current) return;
    AccessibilityInfo.announceForAccessibility(
      current.kind === 'day'
        ? "¡Día hecho! Today's goal is done."
        : current.kind === 'tomorrow'
          ? `Tomorrow, ${tomorrowRest(current.n)}.`
          : current.kind === 'learned'
          ? `${current.word}, learned.`
          : `${current.lead}${current.rest}`
    );
    wave.forEach((v) => v.setValue(0));
    cheer.setValue(0);
    const steps: Animated.CompositeAnimation[] = [];
    // The wave is the day's: the dots completing is what it celebrates.
    if (current.kind === 'day') {
      steps.push(
        Animated.stagger(
          WAVE_STEP_MS,
          wave.slice(0, n).map((v) =>
            Animated.sequence([
              Animated.timing(v, { useNativeDriver: true, toValue: 1, duration: 170, easing: Easing.out(Easing.cubic) }),
              Animated.timing(v, { useNativeDriver: true, toValue: 0, duration: 280, easing: Easing.inOut(Easing.cubic) }),
            ])
          )
        )
      );
    }
    steps.push(
      Animated.timing(cheer, { useNativeDriver: true, toValue: 1, duration: 300, easing: Easing.out(Easing.cubic) }),
      Animated.delay(
        current.kind === 'learned' ? LEARNED_HOLD_MS : current.kind === 'tomorrow' ? TOMORROW_HOLD_MS : CHEER_HOLD_MS
      ),
      Animated.timing(cheer, { useNativeDriver: true, toValue: 0, duration: 360, easing: Easing.inOut(Easing.cubic) })
    );
    const anim = Animated.sequence(steps);
    anim.start(({ finished }) => {
      if (finished) setQueue((q) => q.slice(1));
    });
    return () => anim.stop();
    // Keyed on the cheer's id: a new raise appended behind it must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, n, wave, cheer]);

  /** The shelf pill steps aside while a win plays, so the pill may use the
      strip up to the refresh button on the right. */
  const { width } = useWindowDimensions();
  const seatWidth = Math.max(110, width - 18 - 64);

  const popScale = pop.interpolate({ inputRange: [0, 1], outputRange: [1.9, 1] });
  return (
    <View
      accessible
      accessibilityLabel={done ? `Today's goal done: ${count} words` : `${filled} of ${goal} words today`}
      style={[styles.dots, { top: topInset, height: CHIP_ROW_H }]}
    >
      <Animated.View
        style={[
          styles.dotsRow,
          { opacity: cheer.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) },
        ]}
      >
        {Array.from({ length: n }, (_, i) => {
          const on = i < filled;
          const newest = on && i === filled - 1;
          const lift = wave[i].interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] });
          return (
            <Animated.View
              key={i}
              style={[
                styles.dot,
                n > 5 && styles.dotSmall,
                on && styles.dotOn,
                done && styles.dotDone,
                {
                  transform: [
                    { translateY: wave[i].interpolate({ inputRange: [0, 1], outputRange: [0, -4] }) },
                    { scale: newest ? Animated.multiply(popScale, lift) : lift },
                  ],
                },
              ]}
            />
          );
        })}
      </Animated.View>
      {current && (
        <View pointerEvents="none" style={[styles.cheerSeat, { width: seatWidth }]}>
          <Animated.View
            style={[
              styles.cheer,
              current.kind === 'learned' && styles.cheerLearned,
              current.kind === 'trip' && styles.cheerTrip,
              {
                opacity: cheer,
                transform: [
                  { translateX: cheer.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }) },
                  { scale: cheer.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) },
                ],
              },
            ]}
          >
            {current.kind === 'day' ? (
              <Text style={styles.cheerText} numberOfLines={1}>
                ¡Día hecho!
              </Text>
            ) : current.kind === 'tomorrow' ? (
              <Text style={styles.cheerText} numberOfLines={1}>
                Mañana
                <Text style={styles.cheerQuiet}> · {tomorrowRest(current.n)}</Text>
              </Text>
            ) : current.kind === 'learned' ? (
              <Text style={styles.cheerText} numberOfLines={1}>
                <Text style={styles.cheerStar}>★ </Text>
                {current.word}
                <Text style={styles.cheerQuiet}> · learned</Text>
              </Text>
            ) : (
              <Text style={styles.cheerText} numberOfLines={1}>
                {current.lead}
                <Text style={styles.cheerQuiet}>{current.rest}</Text>
              </Text>
            )}
          </Animated.View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    alignItems: 'center',
    backgroundColor: '#0a0d0b',
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 5,
  },
  refresh: {
    alignItems: 'center',
    backgroundColor: 'rgba(242,245,243,0.1)',
    borderColor: 'rgba(242,245,243,0.14)',
    borderRadius: 999,
    borderWidth: 1,
    height: 34,
    justifyContent: 'center',
    position: 'absolute',
    right: 16,
    width: 34,
  },
  dots: { justifyContent: 'center', left: 18, position: 'absolute' },
  dotsRow: { alignItems: 'center', flexDirection: 'row', gap: 4 },
  /** Where the strip's pills sit, laid over the dots and growing from their
      left edge. Its own width: an absolute child is otherwise only as wide
      as the dots, and the words wrapped a letter per line (2026-11-03). */
  cheerSeat: { alignItems: 'flex-start', left: -6, position: 'absolute' },
  cheer: {
    backgroundColor: '#5ee6a8',
    borderRadius: 999,
    maxWidth: '100%',
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  /** A word learned: gold, the same gold as its reveal in the subtitle. */
  cheerLearned: { backgroundColor: '#ffb627' },
  cheerStar: { color: '#06130d' },
  /** A trip step: the map's blue. */
  cheerTrip: { backgroundColor: '#57b3f2' },
  cheerQuiet: { color: 'rgba(6,19,13,0.6)', fontWeight: '700' },
  cheerText: { color: '#06130d', fontSize: 13, fontWeight: '800', letterSpacing: -0.1 },
  dot: { backgroundColor: 'rgba(242,245,243,0.18)', borderRadius: 999, height: 7, width: 7 },
  dotSmall: { height: 6, width: 6 },
  dotOn: { backgroundColor: '#5ee6a8' },
  dotDone: {
    backgroundColor: '#5ee6a8',
    shadowColor: '#5ee6a8',
    shadowOffset: { height: 0, width: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 4,
  },
  refreshGlyph: { color: '#f2f5f3', fontSize: 18, fontWeight: '700', lineHeight: 20 },
  pill: {
    alignItems: 'center',
    backgroundColor: 'rgba(242,245,243,0.1)',
    borderColor: 'rgba(242,245,243,0.14)',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 7,
  },
  pillText: { color: '#f2f5f3', fontSize: 14, fontWeight: '800' },
  pillInner: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  pillBusy: { backgroundColor: 'rgba(94,230,168,0.14)', borderColor: 'rgba(94,230,168,0.5)' },
  pillTextBusy: { color: '#5ee6a8' },
  loadingDots: { flexDirection: 'row', gap: 3, marginLeft: 1 },
  loadingDot: { backgroundColor: '#5ee6a8', borderRadius: 2, height: 4, width: 4 },
  refreshBusy: { backgroundColor: 'rgba(94,230,168,0.18)', borderColor: 'rgba(94,230,168,0.5)' },
  refreshGlyphBusy: { color: '#5ee6a8' },
  pillDetail: { color: 'rgba(242,245,243,0.6)', fontSize: 13, fontWeight: '700' },
  pillChevron: { color: 'rgba(242,245,243,0.6)', fontSize: 12, fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
