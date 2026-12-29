import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  cancelAnimation,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { ACCENT, ON_ACCENT, TEXT } from '../chrome';
import { CAP, SOFT, Rise, usePanel, useScene } from './Panel';
import { SIDE } from './layout';

/** The height of the picture above a question, before Loro's line. */
export function artHeight(height: number): number {
  return Math.max(168, Math.min(270, height * 0.3)) - 62;
}

// ------------------------------------------------- why: drifting words

type Theme = { id: string; words: readonly string[] };
/** Seconds one row takes to come round; no two alike, so they never line up. */
const ROW_S = [70, 84, 62, 76];
/** An answer's words light up over this long, one after another. */
const SPREAD_MS = 1000;

/**
 * Four rows of Spanish drifting past, dim. Each reason to learn lights up its
 * own words, so an answer is met with the Spanish it stands for. Every row
 * starts one theme further on, so each answer always has words in sight.
 */
export function DriftingWords({ themes, picked }: { themes: readonly Theme[]; picked: readonly string[] }) {
  const { size } = useScene();
  const a = useSharedValue(0);
  const b = useSharedValue(0);
  const c = useSharedValue(0);
  const d = useSharedValue(0);
  const lights = [a, b, c, d];
  const key = themes.map((t) => (picked.includes(t.id) ? '1' : '0')).join('');
  useEffect(() => {
    [a, b, c, d].forEach((v, i) => {
      v.value = withTiming(key[i] === '1' ? 1 : 0, { duration: SPREAD_MS, easing: Easing.linear });
    });
  }, [key, a, b, c, d]);

  const height = artHeight(size.height);
  const fontSize = Math.min(29, Math.max(21, size.height * 0.035), height / 4 / 1.36);
  return (
    <Rise i={0} style={[styles.words, { height }]}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {ROW_S.map((seconds, y) => (
          <WordRow
            key={y}
            seconds={seconds}
            back={y % 2 === 1}
            fontSize={fontSize}
            words={themes[0].words.map((_, x) => {
              const theme = (x + y) % themes.length;
              return { text: themes[theme].words[x], light: lights[theme], turn: (x * 3 + y) % 7 };
            })}
          />
        ))}
      </View>
    </Rise>
  );
}

type Drifting = { text: string; light: SharedValue<number>; turn: number };

function WordRow({ seconds, back, fontSize, words }: { seconds: number; back: boolean; fontSize: number; words: Drifting[] }) {
  const { on } = usePanel();
  const [width, setWidth] = useState(0);
  const p = useSharedValue(0);
  useEffect(() => {
    if (!on || width === 0) {
      cancelAnimation(p);
      return;
    }
    p.value = 0;
    p.value = withRepeat(withTiming(1, { duration: seconds * 1000, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(p);
  }, [on, width, seconds, p]);
  const move = useAnimatedStyle(() => ({
    transform: [{ translateX: -width * (back ? 1 - p.value : p.value) }],
  }));
  return (
    <Animated.View style={[styles.wordRow, move]}>
      {[0, 1].map((half) => (
        <View key={half} style={styles.wordHalf} onLayout={half === 0 ? (e) => setWidth(e.nativeEvent.layout.width) : undefined}>
          {words.map((w) => (
            <DriftWord key={w.text} word={w} fontSize={fontSize} />
          ))}
        </View>
      ))}
    </Animated.View>
  );
}

function DriftWord({ word, fontSize }: { word: Drifting; fontSize: number }) {
  const { light, turn } = word;
  const lit = useAnimatedStyle(() => {
    const t = interpolate(light.value, [turn * 0.07, turn * 0.07 + 0.5], [0, 1], Extrapolation.CLAMP);
    return { color: interpolateColor(t, [0, 1], [TEXT, ACCENT]), opacity: 0.2 + t * 0.8 };
  });
  return (
    <Animated.Text allowFontScaling={false} style={[styles.driftWord, { fontSize, lineHeight: fontSize * 1.36 }, lit]}>
      {word.text}
    </Animated.Text>
  );
}

/** A reason to learn: English until it is chosen, then its Spanish rises in
    big with the English small under it. */
export function FlipTile({ en, es, on, onPress }: { en: string; es: string; on: boolean; onPress: () => void }) {
  const { size } = useScene();
  const sel = useSharedValue(on ? 1 : 0);
  const press = useSharedValue(0);
  useEffect(() => {
    sel.value = withTiming(on ? 1 : 0, { duration: 420, easing: Easing.bezier(0.22, 1, 0.36, 1) });
  }, [on, sel]);
  const face = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(sel.value, [0, 1], [SOFT, ACCENT]),
    transform: [{ scale: 1 - press.value * 0.03 }],
  }));
  const english = useAnimatedStyle(() => ({
    color: interpolateColor(sel.value, [0, 1], [TEXT, ON_ACCENT]),
    opacity: 1 - sel.value * 0.25,
    transform: [{ translateY: sel.value * 17 }, { scale: 1 - sel.value * 0.4 }],
  }));
  const spanish = useAnimatedStyle(() => ({
    opacity: sel.value,
    transform: [{ translateY: -8 + (1 - sel.value) * 16 }],
  }));
  return (
    <Pressable
      style={styles.tileCell}
      onPress={onPress}
      onPressIn={() => {
        press.value = withTiming(1, { duration: 90 });
      }}
      onPressOut={() => {
        press.value = withTiming(0, { duration: 260 });
      }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${en}, ${es}`}
    >
      <Animated.View style={[styles.tile, { height: Math.min(96, Math.max(74, size.height * 0.115)) }, face]}>
        <Animated.Text {...CAP} numberOfLines={1} style={[styles.tileText, english]}>
          {en}
        </Animated.Text>
        <Animated.Text {...CAP} numberOfLines={1} style={[styles.tileText, styles.tileEs, spanish]}>
          {es}
        </Animated.Text>
      </Animated.View>
    </Pressable>
  );
}

// ------------------------------------------- level: how much of it lands

export type HeardWord = {
  text: string;
  /** The answer from which this word is caught: 0, 1, 2; 3 is never. */
  from: number;
};

const HEAR_MS = 4200;

/**
 * One Spanish sentence, dim. Before an answer a soft light runs along it, the
 * way speech passes someone by; an answer lights the words that level would
 * catch, and leaves the rest dark.
 */
export function HeardSentence({ words, level }: { words: readonly HeardWord[]; level: number | null }) {
  const { size } = useScene();
  const { on } = usePanel();
  const t = useSharedValue(0);
  const waiting = on && level === null;
  useEffect(() => {
    if (!waiting) {
      cancelAnimation(t);
      return;
    }
    t.value = 0;
    t.value = withDelay(500, withRepeat(withTiming(1, { duration: HEAR_MS, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(t);
  }, [waiting, t]);
  const height = artHeight(size.height);
  const fontSize = Math.min(28, Math.max(20, size.height * 0.033));
  return (
    <Rise i={0} style={[styles.heard, { height }]}>
      {words.map((w, k) => (
        <Heard key={k} text={w.text} k={k} fontSize={fontSize} t={t} waiting={waiting} lit={level !== null && w.from <= level} />
      ))}
    </Rise>
  );
}

function Heard({ text, k, fontSize, t, waiting, lit }: {
  text: string;
  k: number;
  fontSize: number;
  t: SharedValue<number>;
  waiting: boolean;
  lit: boolean;
}) {
  const caught = useSharedValue(0);
  const passing = useSharedValue(waiting ? 1 : 0);
  useEffect(() => {
    caught.value = withDelay(k * 45, withTiming(lit ? 1 : 0, { duration: 500, easing: Easing.linear }));
  }, [lit, k, caught]);
  useEffect(() => {
    passing.value = withTiming(waiting ? 1 : 0, { duration: 250 });
  }, [waiting, passing]);
  const style = useAnimatedStyle(() => {
    const local = t.value - (k * 170) / HEAR_MS;
    const here = local < 0 ? local + 1 : local;
    const wave = interpolate(here, [0, 0.08, 0.22], [0, 0.55, 0], Extrapolation.CLAMP);
    return { opacity: 0.2 + Math.max(wave * passing.value, caught.value * 0.8) };
  });
  return (
    <Animated.Text
      allowFontScaling={false}
      style={[styles.heardWord, { fontSize, lineHeight: fontSize * 1.3, marginRight: fontSize * 0.28 }, style]}
    >
      {text}
    </Animated.Text>
  );
}

const styles = StyleSheet.create({
  words: { justifyContent: 'center', marginHorizontal: -SIDE, overflow: 'hidden' },
  /** Wider than anything in it, so the row never squeezes its words. */
  wordRow: { flexDirection: 'row', width: 6000 },
  wordHalf: { flexDirection: 'row' },
  driftWord: { fontWeight: '800', letterSpacing: -0.8, marginRight: 18 },

  tileCell: { flexBasis: '47%', flexGrow: 1 },
  tile: { alignItems: 'center', borderRadius: 20, justifyContent: 'center', overflow: 'hidden' },
  tileText: { fontSize: 25, fontWeight: '800', letterSpacing: -0.5 },
  tileEs: { color: ON_ACCENT, position: 'absolute' },

  heard: { alignContent: 'center', flexDirection: 'row', flexWrap: 'wrap', paddingBottom: 12 },
  heardWord: { color: TEXT, fontWeight: '800', letterSpacing: -0.8 },
});
