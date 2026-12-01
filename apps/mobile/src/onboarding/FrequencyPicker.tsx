import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { ACCENT, ChoiceCard, MUTED, ON_ACCENT, TEXT } from './chrome';
import { FREQUENCY } from './copy';

/**
 * THE PACE QUESTION AS A WEEK (Radek, 2026-10-27: "keep the options but I
 * don't like the design"). Same three answers, same ids; what changed is
 * the picture. A week of seven days sits on top and fills in as you choose
 * (three days, every day, every day and then some), with the week's minutes
 * under it, and the answers are three big minute columns rather than three
 * rows of cards, so the screen stops looking like the motivation screen.
 *
 * The minutes-a-week line is the option's own copy multiplied out, the same
 * arithmetic as the plan screen's WEEKLY_MINUTES (steps.tsx), never a claim.
 *
 * MADE IDIOT-PROOF 2026-11-10 (Radek: "we need to make it more idiot
 * proof"). The answers are now three full-width cards at the top, the same
 * ChoiceCard the level screen uses, each saying its minutes in a tile and
 * in words, so what to tap is the first thing on the screen. The week moved
 * under them and is only a picture of the answer: its day circles looked
 * like buttons and did nothing when tapped. The button under the screen
 * says what is missing until something is picked (steps.tsx).
 */

const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** Which days each answer fills: Mon/Wed/Fri for a few times a week. */
const LIT: Record<string, number[]> = {
  light: [0, 2, 4],
  daily: [0, 1, 2, 3, 4, 5, 6],
  serious: [0, 1, 2, 3, 4, 5, 6],
};

export function FrequencyPicker({
  picked,
  onPick,
  weeklyMinutes,
}: {
  picked: string | null;
  onPick: (id: string) => void;
  /** Minutes a week per answer, from the plan's arithmetic. */
  weeklyMinutes: Record<string, number>;
}) {
  const lit = picked ? LIT[picked] ?? [] : [];
  const strong = picked === 'serious';
  const week = picked ? weeklyMinutes[picked] : null;
  return (
    <View>
      <View style={styles.options} accessibilityRole="radiogroup">
        {FREQUENCY.options.map((o) => {
          const on = picked === o.id;
          return (
            <ChoiceCard
              key={o.id}
              label={o.label}
              es={o.es}
              body={o.id === FREQUENCY.suggested ? FREQUENCY.suggestedTag : undefined}
              selected={on}
              icon={<MinutesTile minutes={o.minutes} on={on} />}
              onPress={() => onPick(o.id)}
            />
          );
        })}
      </View>

      <View style={styles.weekCard} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={styles.days}>
          {DAYS.map((d, i) => (
            <Day key={i} letter={d} on={lit.includes(i)} strong={strong} order={lit.indexOf(i)} />
          ))}
        </View>
        <Text style={styles.weekLine}>
          {week ? (
            <>
              About <Text style={styles.weekStrong}>{week} minutes</Text> of Spanish a week
            </>
          ) : (
            FREQUENCY.pickPrompt
          )}
        </Text>
      </View>
    </View>
  );
}

/** The answer's minutes in the card's icon slot: "10 / MIN", mint when picked. */
function MinutesTile({ minutes, on }: { minutes: string; on: boolean }) {
  return (
    <View style={[styles.minTile, on && styles.minTileOn]}>
      <Text style={[styles.minNum, on && styles.minOn]}>{minutes}</Text>
      <Text style={[styles.minUnit, on && styles.minOn]}>MIN</Text>
    </View>
  );
}

function Day({ letter, on, strong, order }: { letter: string; on: boolean; strong: boolean; order: number }) {
  const reduced = useReducedMotion();
  const v = useSharedValue(on ? 1 : 0);
  const s = useSharedValue(strong ? 1 : 0);
  useEffect(() => {
    // The days fill left to right, a beat apart, so a choice reads as a week
    // being planned rather than a switch being thrown.
    const delay = reduced ? 0 : Math.max(0, order) * 45;
    v.value = withDelay(on ? delay : 0, withTiming(on ? 1 : 0, { duration: reduced ? 0 : 260, easing: Easing.out(Easing.cubic) }));
    s.value = withDelay(delay, withTiming(strong && on ? 1 : 0, { duration: reduced ? 0 : 260 }));
  }, [on, strong, order, reduced, v, s]);
  const dot = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(v.value, [0, 1], ['rgba(242,245,243,0.05)', ACCENT]),
    borderColor: interpolateColor(v.value, [0, 1], ['rgba(242,245,243,0.14)', ACCENT]),
    transform: [{ scale: 0.92 + v.value * 0.08 }],
  }));
  const tick = useAnimatedStyle(() => ({ opacity: v.value }));
  /** "As much as I can": a second ring around every day. */
  const halo = useAnimatedStyle(() => ({ opacity: s.value * 0.9, transform: [{ scale: 1 + s.value * 0.18 }] }));
  return (
    <View style={styles.day}>
      <View style={styles.dotSeat}>
        <Animated.View style={[styles.halo, halo]} />
        <Animated.View style={[styles.dot, dot]}>
          <Animated.Text style={[styles.tick, tick]}>✓</Animated.Text>
        </Animated.View>
      </View>
      <Text style={[styles.dayLetter, on && styles.dayLetterOn]}>{letter}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  options: { marginTop: 8 },
  minTile: {
    alignItems: 'center',
    backgroundColor: 'rgba(94,230,168,0.16)',
    borderRadius: 14,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  minTileOn: { backgroundColor: ACCENT },
  minNum: { color: ACCENT, fontSize: 17, fontWeight: '800', letterSpacing: -0.4, lineHeight: 19 },
  minUnit: { color: ACCENT, fontSize: 9, fontWeight: '900', letterSpacing: 0.8 },
  minOn: { color: ON_ACCENT },
  weekCard: {
    backgroundColor: 'rgba(20,26,23,0.9)',
    borderColor: 'rgba(242,245,243,0.08)',
    borderRadius: 22,
    borderWidth: 1,
    marginTop: 16,
    paddingHorizontal: 14,
    paddingVertical: 18,
  },
  days: { flexDirection: 'row', justifyContent: 'space-between' },
  day: { alignItems: 'center', gap: 8 },
  dotSeat: { alignItems: 'center', height: 40, justifyContent: 'center', width: 40 },
  dot: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1.5,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  halo: {
    borderColor: 'rgba(94,230,168,0.45)',
    borderRadius: 999,
    borderWidth: 1.5,
    height: 34,
    position: 'absolute',
    width: 34,
  },
  tick: { color: ON_ACCENT, fontSize: 15, fontWeight: '900' },
  dayLetter: { color: 'rgba(242,245,243,0.4)', fontSize: 12, fontWeight: '800' },
  dayLetterOn: { color: TEXT },
  weekLine: { color: MUTED, fontSize: 15, marginTop: 16, textAlign: 'center' },
  weekStrong: { color: TEXT, fontWeight: '800' },

});
