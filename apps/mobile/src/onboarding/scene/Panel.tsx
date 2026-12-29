import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { ACCENT, MUTED, ON_ACCENT, TEXT } from '../chrome';
import { SIDE, type RowsBox, type SceneSize } from './layout';

/**
 * A SCREEN OF THE SCENE (Radek, 2026-12-29: "extremely smooth").
 *
 * Screens no longer slide past in a row: they are stacked, and the pieces of
 * one leave while the next one's rise into place, a beat apart. The covers
 * and Loro travel behind and above them (Deck.tsx, Bird.tsx), which is what
 * makes it one scene.
 *
 * Every screen is mounted from the start, so nothing here runs on mount:
 * pieces read `on` and move when their screen comes on stage.
 *
 * Text is capped at a small step above the design size: the covers and Loro
 * sit at measured places, and a scene that scrolled would leave them behind.
 */

export const CAP = { maxFontSizeMultiplier: 1.12 } as const;
export const SOFT = 'rgba(242,245,243,0.09)';
const GLIDE = Easing.bezier(0.22, 1, 0.36, 1);

/** Loro's place on a screen: the middle of his feet, and his height. */
export type Perch = { x: number; y: number; h: number };

export type Scene = {
  size: SceneSize;
  /** A screen tells the host where Loro sits on it. */
  perch: (id: string, at: Perch) => void;
  /** The show screen tells the host where its four rows are. */
  rows: (box: RowsBox) => void;
};

export const SceneContext = createContext<Scene | null>(null);
export function useScene(): Scene {
  const scene = useContext(SceneContext);
  if (!scene) throw new Error('useScene outside the onboarding');
  return scene;
}

const PanelContext = createContext<{ id: string; on: boolean }>({ id: '', on: false });
export const PanelProvider = PanelContext.Provider;
export function usePanel() {
  return useContext(PanelContext);
}

/** The frame of a scene screen. Fills the window; its content starts under
    the progress bar. It fades as a whole when it leaves, so a piece with its
    own entrance (the saved chip, the ticket) can never be left behind. */
export function Panel({ children }: { children: ReactNode }) {
  const { size } = useScene();
  const { on } = usePanel();
  const o = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    o.value = withTiming(on ? 1 : 0, { duration: 200, easing: Easing.linear });
  }, [on, o]);
  const fade = useAnimatedStyle(() => ({ opacity: o.value }));
  return (
    <Animated.View style={[styles.panel, { paddingBottom: size.bottom, paddingTop: size.top }, fade]}>
      {children}
    </Animated.View>
  );
}

/** One piece of a screen: rises in after the pieces above it, and goes
    quickly when the screen leaves. */
export function Rise({
  i = 0,
  style,
  onLayout,
  children,
}: {
  /** Its turn, from the top. */
  i?: number;
  style?: StyleProp<ViewStyle>;
  onLayout?: (event: LayoutChangeEvent) => void;
  children?: ReactNode;
}) {
  const { on } = usePanel();
  const o = useSharedValue(0);
  const y = useSharedValue(22);
  useEffect(() => {
    if (on) {
      const wait = 160 + i * 55;
      y.value = 22;
      o.value = withDelay(wait, withTiming(1, { duration: 500, easing: Easing.linear }));
      y.value = withDelay(wait, withTiming(0, { duration: 800, easing: GLIDE }));
    } else {
      o.value = withTiming(0, { duration: 200, easing: Easing.linear });
      y.value = withTiming(-10, { duration: 250, easing: Easing.in(Easing.quad) });
    }
  }, [on, i, o, y]);
  const move = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateY: y.value }] }));
  return (
    <Animated.View style={[style, move]} onLayout={onLayout}>
      {children}
    </Animated.View>
  );
}

export function SceneTitle({ children, center }: { children: string; center?: boolean }) {
  const { size } = useScene();
  const fontSize = size.compact ? 25 : Math.min(32, Math.max(27, size.width * 0.076));
  return (
    <Text
      {...CAP}
      accessibilityRole="header"
      style={[styles.title, { fontSize, lineHeight: fontSize * 1.13 }, center && styles.center]}
    >
      {children}
    </Text>
  );
}

/** The button at the foot of a screen. Waiting, it says what is missing on a
    quiet ground instead of showing a faded button. */
export function SceneButton({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { size } = useScene();
  const ready = useSharedValue(disabled ? 0 : 1);
  const press = useSharedValue(0);
  useEffect(() => {
    ready.value = withTiming(disabled ? 0 : 1, { duration: 350 });
  }, [disabled, ready]);
  const face = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(ready.value, [0, 1], [SOFT, ACCENT]),
    transform: [{ scale: 1 - press.value * 0.025 }],
  }));
  const ink = useAnimatedStyle(() => ({ color: interpolateColor(ready.value, [0, 1], [MUTED, ON_ACCENT]) }));
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      onPressIn={() => {
        press.value = withTiming(1, { duration: 90 });
      }}
      onPressOut={() => {
        press.value = withTiming(0, { duration: 260 });
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Animated.View style={[styles.button, size.compact && styles.buttonCompact, face]}>
        <Animated.Text {...CAP} style={[styles.buttonText, ink]}>
          {label}
        </Animated.Text>
      </Animated.View>
    </Pressable>
  );
}

// ------------------------------------------------------------- Loro's line

const WORD_MS = 110;
const LIT_MS = 300;

/**
 * LORO SAYS IT THE WAY THE APP DOES: a line of Spanish lighting up word by
 * word, its English under it. No bubble. The space on the left is his; Loro
 * himself is one bird above all the screens, who flies to wherever this
 * puts him (Bird.tsx).
 */
export function Say({
  i = 0,
  line,
  height,
  style,
}: {
  i?: number;
  line: { es: string; en: string };
  /** How tall Loro stands here. */
  height?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { size, perch } = useScene();
  const { id, on } = usePanel();
  const h = height ?? (size.compact ? 52 : 62);
  const w = (h * 282) / 420;
  const words = line.es.split(' ');
  const total = words.length * WORD_MS + 700;

  const t = useSharedValue(0);
  /** The first line waits for the screen to arrive; an answer's comes at once. */
  const arrived = useRef(false);
  useEffect(() => {
    if (!on) {
      arrived.current = false;
      return;
    }
    t.value = 0;
    t.value = withDelay(arrived.current ? 0 : 500, withTiming(total, { duration: total, easing: Easing.linear }));
    arrived.current = true;
  }, [on, line.es, total, t]);
  const english = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [words.length * WORD_MS + 100, total], [0, 1], Extrapolation.CLAMP),
  }));

  return (
    <Rise
      i={i}
      style={[styles.say, { minHeight: h }, size.compact && styles.sayCompact, style]}
      onLayout={(e) => {
        const box = e.nativeEvent.layout;
        perch(id, { x: box.x + w / 2, y: box.y + box.height, h });
      }}
    >
      <View style={{ width: w }} />
      <View style={styles.sayText} accessible accessibilityLabel={`${line.es} ${line.en}`}>
        <View style={styles.sayWords}>
          {words.map((word, n) => (
            <SayWord key={`${line.es}-${n}`} text={word} n={n} t={t} small={size.compact} />
          ))}
        </View>
        <Animated.Text {...CAP} style={[styles.sayEn, english]}>
          {line.en}
        </Animated.Text>
      </View>
    </Rise>
  );
}

function SayWord({ text, n, t, small }: { text: string; n: number; t: SharedValue<number>; small: boolean }) {
  const lit = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [n * WORD_MS, n * WORD_MS + LIT_MS], [0.28, 1], Extrapolation.CLAMP),
  }));
  return (
    <Animated.Text {...CAP} style={[styles.sayWord, small && styles.sayWordSmall, lit]}>
      {text}
    </Animated.Text>
  );
}

// ------------------------------------------------------------ one answer

/** A single-answer row: what it says, its Spanish on the right, mint when
    chosen. Only paint moves, so a tap never shifts its neighbours. */
export function AnswerRow({
  label,
  es,
  lead,
  under,
  on,
  onPress,
}: {
  label: string;
  es: string;
  /** A number in front, with its unit under it. */
  lead?: { big: string; small: string };
  under?: string;
  on: boolean;
  onPress: () => void;
}) {
  const { size } = useScene();
  const sel = useSharedValue(on ? 1 : 0);
  const press = useSharedValue(0);
  useEffect(() => {
    sel.value = withTiming(on ? 1 : 0, { duration: 320, easing: Easing.out(Easing.cubic) });
  }, [on, sel]);
  const face = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(sel.value, [0, 1], [SOFT, ACCENT]),
    transform: [{ scale: 1 - press.value * 0.02 }],
  }));
  const ink = useAnimatedStyle(() => ({ color: interpolateColor(sel.value, [0, 1], [TEXT, ON_ACCENT]) }));
  const quiet = useAnimatedStyle(() => ({ color: interpolateColor(sel.value, [0, 1], [MUTED, 'rgba(6,19,13,0.7)']) }));
  const spanish = useAnimatedStyle(() => ({ color: interpolateColor(sel.value, [0, 1], [ACCENT, ON_ACCENT]) }));
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => {
        press.value = withTiming(1, { duration: 90 });
      }}
      onPressOut={() => {
        press.value = withTiming(0, { duration: 260 });
      }}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      accessibilityLabel={[lead && `${lead.big} ${lead.small}`, label, under].filter(Boolean).join(', ')}
    >
      <Animated.View style={[styles.row, size.compact && styles.rowCompact, face]}>
        {lead && (
          <View style={styles.lead}>
            <Animated.Text {...CAP} style={[styles.leadBig, ink]}>
              {lead.big}
            </Animated.Text>
            <Animated.Text {...CAP} style={[styles.leadSmall, quiet]}>
              {lead.small}
            </Animated.Text>
          </View>
        )}
        <View style={styles.rowText}>
          <Animated.Text {...CAP} style={[styles.rowLabel, size.compact && styles.rowLabelCompact, ink]}>
            {label}
          </Animated.Text>
          {under ? (
            <Animated.Text {...CAP} style={[styles.rowUnder, quiet]}>
              {under}
            </Animated.Text>
          ) : null}
        </View>
        <Animated.Text {...CAP} style={[styles.rowEs, spanish]}>
          {es}
        </Animated.Text>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1, paddingHorizontal: SIDE },
  title: { color: TEXT, fontWeight: '800', letterSpacing: -0.8 },
  center: { textAlign: 'center' },

  button: { alignItems: 'center', borderRadius: 18, height: 56, justifyContent: 'center' },
  buttonCompact: { height: 50 },
  buttonText: { fontSize: 18, fontWeight: '800', letterSpacing: -0.2 },

  say: { alignItems: 'flex-end', flexDirection: 'row', gap: 12, marginBottom: 16 },
  sayCompact: { marginBottom: 10 },
  sayText: { flex: 1, paddingBottom: 5 },
  sayWords: { columnGap: 5, flexDirection: 'row', flexWrap: 'wrap' },
  sayWord: { color: TEXT, fontSize: 21, fontWeight: '800', letterSpacing: -0.4, lineHeight: 25 },
  sayWordSmall: { fontSize: 19, lineHeight: 23 },
  sayEn: { color: MUTED, fontSize: 15, fontWeight: '500', lineHeight: 19, marginTop: 2 },

  row: {
    alignItems: 'center',
    borderRadius: 20,
    flexDirection: 'row',
    gap: 14,
    minHeight: 62,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  rowCompact: { minHeight: 50, paddingVertical: 5 },
  rowText: { flex: 1 },
  rowLabel: { fontSize: 18, fontWeight: '700', letterSpacing: -0.3 },
  rowLabelCompact: { fontSize: 17 },
  rowUnder: { fontSize: 14, fontWeight: '600' },
  rowEs: { fontSize: 16, fontWeight: '600' },
  lead: { width: 54 },
  leadBig: { fontSize: 25, fontVariant: ['tabular-nums'], fontWeight: '800', letterSpacing: -1, lineHeight: 28 },
  leadSmall: { fontSize: 13, fontWeight: '600', lineHeight: 15 },
});
