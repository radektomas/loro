import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

/**
 * Tab-bar icons: Words and Progress from plain Views, Home from
 * react-native-svg, which has been in the binary since the Words road.
 *
 * The previous glyphs (▶ ◆ ▲) were Unicode characters, which is why they looked
 * mismatched: each comes from a different part of the font with its own weight,
 * baseline and optical size, and none of that is controllable.
 *
 * ONE GRID FOR ALL THREE: an 18×18 box, 2px strokes, same corner radius. That
 * shared geometry is what makes them read as a set.
 */

const BOX = 18;
const STROKE = 2;

/** Home — a house, one stroke, on the same grid. */
export function HomeIcon({ color, active }: { color: string; active: boolean }) {
  return (
    <Svg width={BOX} height={BOX} viewBox="0 0 18 18">
      <Path
        d="M2 8.2 9 2l7 6.2V15a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 15zM7 16.4v-4.2h4v4.2"
        fill="none"
        stroke={color}
        strokeWidth={active ? STROKE : 1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** Words — three stacked lines of uneven length: a list of saved words. */
export function WordsIcon({ color, active }: { color: string; active: boolean }) {
  const h = active ? STROKE : 1.5;
  return (
    <View style={[styles.box, styles.stack]}>
      <View style={[styles.line, { backgroundColor: color, height: h, width: 16 }]} />
      <View style={[styles.line, { backgroundColor: color, height: h, width: 11 }]} />
      <View style={[styles.line, { backgroundColor: color, height: h, width: 14 }]} />
    </View>
  );
}

/** Progress — three rising bars. Reads as "climbing", which is the tier ladder. */
export function ProgressIcon({ color, active }: { color: string; active: boolean }) {
  const w = active ? 4 : 3;
  return (
    <View style={[styles.box, styles.bars]}>
      <View style={[styles.bar, { backgroundColor: color, height: 7, width: w }]} />
      <View style={[styles.bar, { backgroundColor: color, height: 12, width: w }]} />
      <View style={[styles.bar, { backgroundColor: color, height: 17, width: w }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    height: BOX,
    justifyContent: 'center',
    width: BOX,
  },
  stack: { gap: 3, justifyContent: 'center' },
  line: { borderRadius: 999 },
  bars: { alignItems: 'flex-end', flexDirection: 'row', gap: 3 },
  bar: { borderRadius: 999 },
});
