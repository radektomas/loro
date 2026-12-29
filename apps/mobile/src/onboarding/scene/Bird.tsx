import { memo, useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { BRAND } from '../brand';

/**
 * ONE LORO, ABOVE EVERY SCREEN. He does not get redrawn on each page: he flies
 * from where he was to where the next screen wants him, leaning into it and
 * beating a little while he is quick, breathing once he has landed.
 *
 * The flight is worked out frame by frame on the UI thread because the lean
 * and the beat come from his speed, which an animation helper does not tell.
 */

export type BirdSeat = {
  /** The middle of his feet. */
  x: number;
  y: number;
  h: number;
  /** On the first screen he is inside the logo: placed, not drawn. */
  hidden?: boolean;
  /** No seat here: he flies off to the right. */
  gone?: boolean;
};

const W = 93;
const H = 140;
/** Settles in about a second. No bounce: see `glide`. */
const SPEED = 4.6;

/** One exact step of a spring with no bounce, returning place and speed. */
function glide(x: number, v: number, to: number, w: number, dt: number): [number, number] {
  'worklet';
  const y = x - to;
  const j = v + y * w;
  const e = Math.exp(-w * dt);
  return [to + (y + j * dt) * e, (v - j * w * dt) * e];
}

type Flight = { x: number; y: number; h: number; vx: number; vy: number; vh: number; t: number };

export const Bird = memo(function Bird({ seat, waving, width }: { seat: BirdSeat; waving: boolean; width: number }) {
  const reduced = useReducedMotion();
  const to = useSharedValue<BirdSeat>(seat);
  const now = useSharedValue<Flight>({ x: seat.x, y: seat.y, h: seat.h, vx: 0, vy: 0, vh: 0, t: 0 });
  /** He starts wherever the first screen's logo turns out to be. */
  const placed = useSharedValue(false);
  const shown = useSharedValue(0);
  const wave = useSharedValue(0);

  useEffect(() => {
    to.value = seat;
    shown.value = withTiming(seat.hidden ? 0 : 1, { duration: 250 });
  }, [seat, to, shown]);
  useEffect(() => {
    wave.value = withTiming(waving ? 1 : 0, { duration: 350 });
  }, [waving, wave]);

  useFrameCallback((frame) => {
    'worklet';
    const target = to.value;
    const b = now.value;
    const dt = Math.min(0.05, (frame.timeSincePreviousFrame ?? 16) / 1000);
    if (reduced || (target.hidden && !placed.value)) {
      placed.value = placed.value || target.y > 0;
      now.value = { x: target.x, y: target.y, h: target.h, vx: 0, vy: 0, vh: 0, t: b.t };
      return;
    }
    let { x, y, h, vx, vy, vh } = b;
    // Off stage on the right, he comes back from the left, the way he faces.
    if (!target.gone && !target.hidden && x > width + 50) {
      x = -90;
      y = target.y - 130;
      h = target.h;
      vx = 0;
      vy = 0;
      vh = 0;
    }
    [x, vx] = glide(x, vx, target.x, SPEED, dt);
    [y, vy] = glide(y, vy, target.y, SPEED, dt);
    [h, vh] = glide(h, vh, target.h, SPEED, dt);
    now.value = { x, y, h, vx, vy, vh, t: b.t + dt };
  });

  const body = useAnimatedStyle(() => {
    const b = now.value;
    const speed = Math.min(1, Math.hypot(b.vx, b.vy) / 420);
    const beat = Math.sin(b.t * 19) * 7 * speed;
    const breath = reduced ? 0 : Math.sin(b.t * 2.1) * 0.012 * (1 - speed);
    const lean = Math.max(-1, Math.min(1, b.vx / 700)) * 15;
    return {
      opacity: shown.value,
      transform: [
        { translateX: b.x - W / 2 },
        { translateY: b.y - H + beat - speed * 14 },
        { rotate: `${lean}deg` },
        { scaleX: b.h / H },
        { scaleY: (b.h / H) * (1 + breath) },
      ],
    };
  });
  const still = useAnimatedStyle(() => ({ opacity: 1 - wave.value }));
  const hello = useAnimatedStyle(() => ({ opacity: wave.value }));

  return (
    <Animated.View
      style={[styles.bird, body]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.Image source={BRAND.parrot} style={[styles.pose, still]} resizeMode="contain" />
      <Animated.Image source={BRAND.parrotWaving} style={[styles.pose, styles.waving, hello]} resizeMode="contain" />
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  bird: { height: H, left: 0, position: 'absolute', top: 0, transformOrigin: '50% 100%', width: W },
  pose: { bottom: 0, height: H, left: 0, position: 'absolute', width: W },
  /** The waving pose is wider for its height (375 by 420). */
  waving: { left: (W - (H * 375) / 420) / 2, width: (H * 375) / 420 },
});
