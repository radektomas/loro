import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { ACCENT, MUTED, ON_ACCENT, TEXT } from './chrome';
import { FREQUENCY } from './copy';
import { AnswerRow, CAP, Rise, useScene } from './scene/Panel';

/**
 * THE PACE QUESTION: three answers first, and the week they make under them.
 *
 * The picture is seven bars, one a day, that fill as high as the answer is
 * long (three of them for "a few times a week"). It is only a picture: there
 * is nothing on it that looks like a button, because the round day marks it
 * had until 2026-11-10 were tapped and did nothing.
 *
 * The minutes-a-week line is the answer's own numbers multiplied out, the
 * same arithmetic as the plan screen's, never a claim.
 */

const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
/** Mon, Wed and Fri for a few times a week. */
const SOME_DAYS = [0, 2, 4];
/** How much of a day's bar each answer fills. */
const FILL: Record<string, number> = { light: 0.4, daily: 0.64, serious: 1 };

function onDay(pace: string, day: number): boolean {
  return pace !== 'light' || SOME_DAYS.includes(day);
}

export function PaceAnswers({ picked, onPick }: { picked: string; onPick: (id: string) => void }) {
  const { size } = useScene();
  return (
    <Rise i={2} style={{ gap: size.compact ? 7 : 10, marginTop: size.compact ? 12 : 20 }}>
      {FREQUENCY.options.map((o) => (
        <AnswerRow
          key={o.id}
          lead={{ big: o.minutes, small: 'min' }}
          label={o.label}
          under={o.id === FREQUENCY.suggested ? FREQUENCY.suggestedTag : undefined}
          es={o.es}
          on={picked === o.id}
          onPress={() => onPick(o.id)}
        />
      ))}
    </Rise>
  );
}

export function PaceWeek({ picked, minutes }: { picked: string; minutes: number }) {
  const { size } = useScene();
  const height = size.compact ? 72 : Math.min(122, Math.max(84, size.height * 0.15));
  const label = FREQUENCY.options.find((o) => o.id === picked)?.minutes ?? '';
  return (
    <Rise i={3} style={[styles.week, size.compact && styles.weekCompact]}>
      <View style={styles.days} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {DAYS.map((letter, day) => (
          <Day key={day} day={day} letter={letter} height={height} fill={onDay(picked, day) ? FILL[picked] ?? 0 : 0} label={label} />
        ))}
      </View>
      <Text {...CAP} style={styles.line}>
        About <Text style={styles.strong}>{minutes} minutes</Text> of Spanish a week
      </Text>
    </Rise>
  );
}

function Day({ day, letter, height, fill, label }: { day: number; letter: string; height: number; fill: number; label: string }) {
  const v = useSharedValue(0);
  const on = useSharedValue(0);
  useEffect(() => {
    // Left to right, a beat apart, so it reads as a week being planned.
    v.value = withDelay(day * 45, withTiming(fill, { duration: 900, easing: Easing.bezier(0.22, 1, 0.36, 1) }));
    on.value = withTiming(fill > 0 ? 1 : 0, { duration: 300 });
  }, [day, fill, v, on]);
  const bar = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - v.value) * height + (v.value < 0.01 ? 2 : 0) }] }));
  const ink = useAnimatedStyle(() => ({ color: interpolateColor(on.value, [0, 1], [MUTED, TEXT]) }));
  return (
    <View style={styles.day}>
      <View style={[styles.slot, { height }]}>
        <Animated.View style={[styles.bar, { height }, bar]}>
          <Text allowFontScaling={false} style={styles.barText}>
            {label}
          </Text>
        </Animated.View>
      </View>
      <Animated.Text allowFontScaling={false} style={[styles.letter, ink]}>
        {letter}
      </Animated.Text>
    </View>
  );
}

const styles = StyleSheet.create({
  week: { marginTop: 'auto', paddingBottom: 14, paddingTop: 14 },
  weekCompact: { paddingBottom: 8, paddingTop: 8 },
  days: { flexDirection: 'row', gap: 6 },
  day: { flex: 1, gap: 6 },
  slot: { backgroundColor: 'rgba(242,245,243,0.05)', borderRadius: 13, overflow: 'hidden' },
  bar: { backgroundColor: ACCENT, borderRadius: 13, paddingTop: 6 },
  barText: { color: ON_ACCENT, fontSize: 15, fontWeight: '800', textAlign: 'center' },
  letter: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  line: { color: MUTED, fontSize: 16, marginTop: 8, textAlign: 'center' },
  strong: { color: TEXT, fontWeight: '800' },
});
