import { useMemo } from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { Easing, FadeInDown, useReducedMotion } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { getCatalog } from '@loro/core/catalog';
import { collectionVideos } from '@loro/core/catalog/collectionVideos';
import { REELS, collectionOf } from '@loro/core/collections';
import { episodeIdOf } from '@loro/core/episodeParts';
import { TypingMock } from '../onboarding/art';
import { BRAND } from '../onboarding/brand';
import { ACCENT, ON_ACCENT, TEXT } from '../onboarding/chrome';
import { CAP } from '../onboarding/scene/Panel';

/**
 * THE ONE-PAGE WALL'S SELL, in the look of the onboarding it follows (Radek,
 * 2026-12-29: "update it design wise and fact wise"): Loro and the owner's
 * line with no bubble round it, then what the subscription holds, ticked the
 * way the plan was. "Your plan is ready" and the level chips are gone: the
 * ticket one screen earlier says both.
 *
 * NO SHOW PICTURES OR NAMES HERE. The covers belong to the start, the show
 * screen and the lesson; next to a price they would also read as if the shows
 * themselves were what is being sold.
 */

/** Every number is counted on the device and rounded DOWN, never typed. */
function whatIsInside(words: number): string[] {
  const episodes = new Set(collectionVideos.map(episodeIdOf)).size;
  const clips = getCatalog().filter((v) => collectionOf(v) === REELS).length;
  const round = Math.floor(clips / 100) * 100;
  return [
    // A catalog still on its way says "short clips", not a small number.
    `${episodes} full episodes and ${round > 0 ? `${round}+ ` : ''}short clips`,
    `${words.toLocaleString('en-US')}+ words you can tap`,
    'Saved words come back until they stick',
  ];
}

export function OnePage({ words, tight }: { words: number; tight: boolean }) {
  const lines = useMemo(() => whatIsInside(words), [words]);
  return (
    <>
      <Piece i={0} style={[styles.hero, tight && styles.heroTight]}>
        <Image
          source={BRAND.parrotWaving}
          style={tight ? styles.parrotTight : styles.parrot}
          resizeMode="contain"
          accessibilityRole="image"
          accessibilityLabel="Loro the parrot"
        />
        <View
          style={styles.line}
          accessible
          accessibilityRole="header"
          accessibilityLabel="We want you to try Loro for free"
        >
          <TypingMock
            before={['We', 'want', 'you', 'to', 'try', 'Loro', 'for']}
            answer="free"
            after={[]}
            gloss=""
            isCurrent
            bar={false}
            frame={false}
            size={tight ? 23 : 27}
          />
        </View>
      </Piece>
      <View style={[styles.lines, tight && styles.linesTight]}>
        {lines.map((text, i) => (
          <Piece key={i} i={i + 1} style={styles.row}>
            <View style={styles.tick}>
              <Svg width={13} height={13} viewBox="0 0 12 12">
                <Path
                  d="M2 6.4 4.8 9.2 10 3.4"
                  stroke={ON_ACCENT}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              </Svg>
            </View>
            <Text {...CAP} style={[styles.text, tight && styles.textTight]}>
              {text}
            </Text>
          </Piece>
        ))}
      </View>
    </>
  );
}

/** Rises in after the piece above it, as on every onboarding screen. */
function Piece({ i, style, children }: { i: number; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <Animated.View
      entering={reduced ? undefined : FadeInDown.delay(120 + i * 70).duration(700).easing(Easing.bezier(0.22, 1, 0.36, 1))}
      style={style}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', flexDirection: 'row', gap: 12 },
  heroTight: { gap: 8 },
  /** The waving pose is 375 by 420. */
  parrot: { height: 124, width: 111 },
  parrotTight: { height: 88, width: 79 },
  line: { flex: 1 },
  lines: { gap: 14, marginTop: 28 },
  linesTight: { gap: 8, marginTop: 12 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 12 },
  tick: {
    alignItems: 'center',
    backgroundColor: ACCENT,
    borderRadius: 12,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  text: { color: TEXT, flex: 1, fontSize: 16.5, fontWeight: '700', letterSpacing: -0.2, lineHeight: 22 },
  textTight: { fontSize: 15, lineHeight: 19 },
});
