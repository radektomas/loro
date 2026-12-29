import { memo, useEffect } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import peppa from '../../../assets/onboarding/mood-peppa.jpg';
import caso from '../../../assets/onboarding/mood-caso.jpg';
import bob from '../../../assets/onboarding/mood-bob.jpg';
import bluey from '../../../assets/onboarding/mood-bluey.jpg';
import { GROUND } from '../chrome';
import { SHELF, type ShowId } from './layout';

/**
 * The light of the show on screen, behind the lesson: four washes of plain
 * colour (nine averaged dots each, no picture left in them), crossfading over
 * the onboarding's own green.
 */
const LIGHT: Record<ShowId, number> = { peppa, caso, bob, bluey };

export const Mood = memo(function Mood({ show, height }: { show: ShowId | null; height: number }) {
  return (
    <View style={[styles.box, { height: Math.round(height * 0.75) }]} pointerEvents="none">
      {SHELF.map((k) => (
        <Wash key={k} source={LIGHT[k]} on={k === show} />
      ))}
    </View>
  );
});

function Wash({ source, on }: { source: number; on: boolean }) {
  const o = useSharedValue(0);
  useEffect(() => {
    o.value = withTiming(on ? 0.34 : 0, { duration: 1000, easing: Easing.linear });
  }, [on, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]}>
      <Image source={source} style={styles.wash} resizeMode="stretch" />
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="moodFade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset={0} stopColor={GROUND} stopOpacity={0} />
            <Stop offset={0.98} stopColor={GROUND} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#moodFade)" />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: { left: 0, position: 'absolute', right: 0, top: 0 },
  /** Ends just inside the fade, so its edge never shows as a line. */
  wash: { bottom: 4, height: undefined, left: 0, position: 'absolute', right: 0, top: 0, width: '100%' },
});
