import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { findCollection } from '@loro/core/collections';
import { episodeIdOf } from '@loro/core/episodeParts';
import type { Video } from '@loro/core/types';
import { BRAND } from '../onboarding/brand';
import { trackOnce } from '../platform/analytics';
import { Art } from './EpisodeArt';
import { PlayGlyph } from './PlayButton';

/**
 * LORO LEANS IN FROM THE SIDE OF HOME and offers the show they picked in
 * onboarding (helloBus.ts has the why). Nothing is blocked: Home scrolls and
 * every show can be tapped behind him.
 *
 * He waits for the app to be the active one, because right after a purchase
 * Apple's own "You're all set" is still on top, and then a beat more, so Home
 * is seen before anyone talks over it.
 */
const AFTER_HOME_MS = 900;
const OFF = -150;

export function HomeHello({
  show,
  video,
  onWatch,
  onLater,
}: {
  show: string;
  video: Video;
  onWatch: () => void;
  onLater: () => void;
}) {
  const reduced = useReducedMotion();
  const [up, setUp] = useState(false);
  const leaving = useRef(false);
  const bird = useSharedValue(0);
  const bubble = useSharedValue(0);
  const wave = useSharedValue(0);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setUp(true), AFTER_HOME_MS);
    };
    if (AppState.currentState === 'active') arm();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') arm();
      else if (timer) clearTimeout(timer);
    });
    return () => {
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (!up) return;
    trackOnce('homeHello', 'home_offer_shown', { show });
    if (reduced) {
      bird.value = 1;
      bubble.value = withTiming(1, { duration: 200 });
      return;
    }
    bird.value = withSpring(1, { damping: 15, stiffness: 130 });
    bubble.value = withDelay(320, withSpring(1, { damping: 16, stiffness: 190 }));
    const swing = { duration: 170, easing: Easing.inOut(Easing.quad) };
    wave.value = withDelay(
      450,
      withSequence(withTiming(1, swing), withTiming(-1, swing), withTiming(1, swing), withTiming(0, swing))
    );
  }, [up, reduced, show, bird, bubble, wave]);

  const later = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    bubble.value = withTiming(0, { duration: 140 });
    bird.value = withDelay(
      80,
      withTiming(0, { duration: 260, easing: Easing.in(Easing.quad) }, () => {
        runOnJS(onLater)();
      })
    );
  }, [bird, bubble, onLater]);

  const birdStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - bird.value) * OFF }, { rotate: `${10 + wave.value * 4}deg` }],
  }));
  // Grows out of its tail, which points at him.
  const bubbleStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, bubble.value * 1.4),
    transform: [{ scale: 0.86 + bubble.value * 0.14 }],
  }));

  if (!up) return null;
  const label = findCollection(show).label;
  const length = `${Math.max(1, Math.round((video.durationSeconds ?? 0) / 60))} min`;
  const where = video.clip && video.clip.of > 1 ? `Part 1 of ${video.clip.of} · ${length}` : length;

  return (
    <View style={styles.root} pointerEvents="box-none">
      <Animated.View style={[styles.bird, birdStyle]} pointerEvents="none" accessibilityElementsHidden>
        {/* The picture's blacks (pupil, mouth) are holes that the app's dark
            ground fills everywhere else. Here the shows' covers are behind. */}
        <View style={styles.eye} />
        <View style={styles.mouth} />
        <Image source={BRAND.parrotWaving} style={styles.birdArt} resizeMode="contain" />
      </Animated.View>
      <Animated.View style={[styles.bubble, bubbleStyle]} accessibilityLiveRegion="polite">
        <View style={styles.tail} />
        <Text style={styles.title}>Hey! Want to watch {label}?</Text>
        <Text style={styles.body}>It’s the show you picked.</Text>
        <Pressable
          onPress={onWatch}
          accessibilityRole="button"
          accessibilityLabel={`Watch ${label}: ${video.title ?? ''}, ${where}`}
          style={({ pressed }) => [styles.episode, pressed && styles.pressed]}
        >
          <View style={styles.thumb}>
            <Art episodeId={episodeIdOf(video)} size="sddefault" />
          </View>
          <View style={styles.flex}>
            <Text style={styles.episodeTitle} numberOfLines={2}>
              {video.title}
            </Text>
            <Text style={styles.where}>{where}</Text>
          </View>
        </Pressable>
        <Pressable
          onPress={onWatch}
          accessibilityRole="button"
          style={({ pressed }) => [styles.watch, pressed && styles.pressed]}
        >
          <PlayGlyph size={14} color={ON_MINT} />
          <Text style={styles.watchText}>Watch it</Text>
        </Pressable>
        <Pressable
          onPress={later}
          accessibilityRole="button"
          style={({ pressed }) => [styles.later, pressed && styles.pressed]}
        >
          <Text style={styles.laterText}>I’ll look around</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const MINT = '#5ee6a8';
const ON_MINT = '#06130d';
const INK = '#f2f5f3';
const CARD = '#1d2622';

const styles = StyleSheet.create({
  root: { bottom: 0, left: 0, position: 'absolute', right: 0 },
  flex: { flex: 1 },
  pressed: { opacity: 0.75 },
  /** Partly off the edge: he leans in, he does not stand there. */
  bird: { bottom: 10, height: 150, left: -36, position: 'absolute', width: 134 },
  birdArt: { height: 150, width: 134 },
  eye: { backgroundColor: '#0a0d0b', borderRadius: 9, height: 25, left: 56.5, position: 'absolute', top: 33, width: 17.5 },
  mouth: { backgroundColor: '#0a0d0b', borderRadius: 5, height: 11, left: 77, position: 'absolute', top: 60, width: 12 },
  bubble: {
    backgroundColor: CARD,
    borderColor: 'rgba(94,230,168,0.28)',
    borderRadius: 22,
    borderWidth: 1,
    marginBottom: 18,
    marginLeft: 104,
    marginRight: 14,
    padding: 16,
    paddingBottom: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 24,
    transformOrigin: '0% 70%',
  },
  tail: {
    backgroundColor: CARD,
    borderBottomWidth: 1,
    borderColor: 'rgba(94,230,168,0.28)',
    borderLeftWidth: 1,
    bottom: 74,
    height: 16,
    left: -9,
    position: 'absolute',
    transform: [{ rotate: '45deg' }],
    width: 16,
  },
  title: { color: INK, fontSize: 18, fontWeight: '800', letterSpacing: -0.3, lineHeight: 23 },
  body: { color: 'rgba(242,245,243,0.66)', fontSize: 14, marginTop: 2 },
  episode: { alignItems: 'center', flexDirection: 'row', gap: 10, marginTop: 12 },
  thumb: { aspectRatio: 16 / 9, backgroundColor: '#161c19', borderRadius: 10, overflow: 'hidden', width: 92 },
  episodeTitle: { color: INK, fontSize: 14, fontWeight: '700', lineHeight: 18 },
  where: { color: 'rgba(242,245,243,0.6)', fontSize: 12.5, fontVariant: ['tabular-nums'], marginTop: 1 },
  watch: {
    alignItems: 'center',
    backgroundColor: MINT,
    borderRadius: 999,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    marginTop: 14,
    minHeight: 46,
  },
  watchText: { color: ON_MINT, fontSize: 16, fontWeight: '800' },
  later: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  laterText: { color: 'rgba(242,245,243,0.7)', fontSize: 14.5, fontWeight: '700' },
});
