import { StyleSheet, Text, View } from 'react-native';
import type { LearnStep } from '@loro/core/roadmap';
import { KNOWN_BOX } from '@loro/core/srs';

/**
 * HOW FAR A WORD IS FROM LEARNED, IN ONE PICTURE (Radek, 2026-12-07: make
 * "how many times a user has to write it to learn it" noticeable, "for
 * example a colour difference"). The word card, the road and the feed's
 * blank chip all draw a word's step (core roadmap.learnStep) with these, so
 * the three always look alike.
 *
 *   0 of 3   white      ○○○
 *   1 of 3   pale mint  ●○○
 *   2 of 3   mint       ●●○
 *   learned  mint       ✓
 *
 * The pips always come with the colour, so it never rests on colour alone.
 * Yellow means "almost right" in the feed and blue means level words, so
 * neither is a step. Gold stays the feed's one-off "★ learned" MOMENT; the
 * learned STATE is mint, as on the road since it was calmed to one accent.
 */
export const STEP_COLOR: Record<LearnStep, string> = {
  0: '#f2f5f3',
  1: '#b9f3d6',
  2: '#5ee6a8',
  learned: '#5ee6a8',
};

/** "Written right 1 of 3" / "Learned". */
export function stepLine(step: LearnStep): string {
  return step === 'learned' ? 'Learned' : `Written right ${step} of ${KNOWN_BOX}`;
}

/** The step as pips (or a check once learned), sized for where it sits. */
export function StepPips({ step, size = 10, dim = 'rgba(242,245,243,0.18)' }: { step: LearnStep; size?: number; dim?: string }) {
  if (step === 'learned') {
    return (
      <Text style={[styles.check, { color: STEP_COLOR.learned, fontSize: size + 4, lineHeight: size + 6 }]}>✓</Text>
    );
  }
  return (
    <View style={[styles.row, { gap: Math.round(size * 0.5) }]} accessibilityLabel={stepLine(step)}>
      {Array.from({ length: KNOWN_BOX }, (_, i) => (
        <View
          key={i}
          style={{
            backgroundColor: i < step ? STEP_COLOR[step] : dim,
            borderRadius: 999,
            height: size,
            width: size,
          }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', flexDirection: 'row' },
  check: { fontWeight: '900' },
});
