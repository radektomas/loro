import { memo, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Art } from '../../feed/EpisodeArt';
import { GROUND } from '../chrome';
import { WALL_COLUMNS, WALL_GAP, WALL_TILT, wallColumns, type SceneSize } from './layout';

/**
 * THE WALL OF SHOWS behind the first screen: three columns of covers, leaning,
 * drifting slowly past each other. Leaving the screen, it lifts a little and
 * is gone before the next screen's words arrive (Radek, 2026-12-29: the covers
 * stayed "for like a second through the second screen and looks janky").
 *
 * Three moving views, not thirty: each column is one strip that loops. Once
 * it has left it is unmounted, so its pictures are not held for the rest of
 * the flow; coming back mounts it again above the screen and lowers it.
 */

const COLUMNS = wallColumns();
/** Points a second. */
const DRIFT = 15;
/** How long the covers take to go, and to come back. */
const OUT_MS = 240;
const IN_MS = 450;
/** Unmounted well after that, so the work never lands in the move. */
const GONE_MS = 1700;
/** How far they rise as they go. */
const LIFT = 70;
/** The first wall of a launch is already in place; later ones fade in. */
let firstWall = true;
/** Where the lyrics start; the wall fades into the ground above them. */
const FADE = 230;

export const Wall = memo(function Wall({
  on,
  size,
  logoY,
}: {
  on: boolean;
  size: SceneSize;
  /** The top of the logo, measured by the first screen. */
  logoY: number;
}) {
  const [mounted, setMounted] = useState(on);
  useEffect(() => {
    if (on) {
      setMounted(true);
      return;
    }
    const timer = setTimeout(() => setMounted(false), GONE_MS);
    return () => clearTimeout(timer);
  }, [on]);
  if (!mounted) return null;
  return <WallStrips on={on} size={size} logoY={logoY} />;
});

function WallStrips({ on, size, logoY }: { on: boolean; size: SceneSize; logoY: number }) {
  const w = size.width * 0.5;
  const step = (w * 9) / 16 + WALL_GAP;
  const loop = COLUMNS[0].length * step;
  // The part of a leaning column that can be seen, with a margin.
  const reach = size.height * 0.8 + 140;

  const p = useSharedValue(0);
  useEffect(() => {
    p.value = withRepeat(withTiming(1, { duration: (loop / DRIFT) * 1000, easing: Easing.linear }), -1, false);
  }, [loop, p]);

  const cover = useSharedValue(on && firstWall ? 1 : 0);
  const drift = useSharedValue(on && firstWall ? 0 : 1);
  useEffect(() => {
    firstWall = false;
    cover.value = withTiming(on ? 1 : 0, { duration: on ? IN_MS : OUT_MS, easing: Easing.linear });
    drift.value = withTiming(on ? 0 : 1, { duration: on ? IN_MS * 2 : OUT_MS, easing: on ? Easing.out(Easing.cubic) : Easing.in(Easing.quad) });
  }, [on, cover, drift]);
  const wallStyle = useAnimatedStyle(() => ({
    opacity: cover.value,
    transform: [{ translateY: -LIFT * drift.value }, { rotate: `${WALL_TILT}rad` }],
  }));

  /** The ground and the shade go once the covers have. */
  const shade = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    shade.value = on ? withTiming(1, { duration: 400 }) : withDelay(OUT_MS, withTiming(0, { duration: 260 }));
  }, [on, shade]);
  const shadeStyle = useAnimatedStyle(() => ({ opacity: shade.value }));

  const top = Math.max(0, logoY - 190);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View
        style={[
          {
            flexDirection: 'row',
            gap: WALL_GAP,
            height: reach,
            left: size.width / 2 - (w * WALL_COLUMNS + WALL_GAP * (WALL_COLUMNS - 1)) / 2,
            position: 'absolute',
            top: size.height * 0.26 - reach / 2,
          },
          wallStyle,
        ]}
      >
        {COLUMNS.map((ids, c) => (
          <Column key={c} ids={ids} c={c} p={p} w={w} step={step} loop={loop} reach={reach} />
        ))}
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, shadeStyle]}>
        <View style={{ height: size.top + 40, left: 0, position: 'absolute', right: 0, top: 0 }}>
          <Fade id="wallTop" stops={[[0, 0.8], [1, 0]]} />
        </View>
        <View style={{ height: FADE, left: 0, position: 'absolute', right: 0, top }}>
          <Fade id="wallFoot" stops={[[0, 0], [0.56, 0.72], [1, 1]]} />
        </View>
        <View style={{ backgroundColor: GROUND, bottom: 0, left: 0, position: 'absolute', right: 0, top: top + FADE - 1 }} />
      </Animated.View>
    </View>
  );
}

function Column({
  ids,
  c,
  p,
  w,
  step,
  loop,
  reach,
}: {
  ids: readonly string[];
  c: number;
  p: SharedValue<number>;
  w: number;
  step: number;
  loop: number;
  reach: number;
}) {
  // The outer columns drift up, the middle one down.
  const down = c === 1;
  const strip = useAnimatedStyle(() => ({
    transform: [{ translateY: -loop * (down ? 1 - p.value : p.value) }],
  }));
  const count = Math.ceil((loop + reach) / step) + 1;
  return (
    <Animated.View style={[{ width: w }, strip]}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[styles.cover, { height: step - WALL_GAP, marginBottom: WALL_GAP, width: w }]}>
          <Art episodeId={ids[i % ids.length]} size="sddefault" />
        </View>
      ))}
    </Animated.View>
  );
}
/** The ground colour, fading. */
function Fade({ id, stops }: { id: string; stops: [number, number][] }) {
  return (
    <Svg width="100%" height="100%">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          {stops.map(([offset, opacity]) => (
            <Stop key={offset} offset={offset} stopColor={GROUND} stopOpacity={opacity} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

const styles = StyleSheet.create({
  cover: { backgroundColor: '#161c19', borderRadius: 13, overflow: 'hidden' },
});
