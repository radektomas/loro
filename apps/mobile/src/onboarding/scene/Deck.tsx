import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
import { Art } from '../../feed/EpisodeArt';
import {
  COVERS,
  DECK_DEPTH,
  SHELF,
  deckDepth,
  deckSeat,
  type DeckScene,
  type RowsBox,
  type SceneSize,
  type ShowId,
} from './layout';

/**
 * TWELVE COVERS THAT TRAVEL: dealt into four piles on the show screen, then
 * their own cover grows into the lesson, with two more episodes of that show
 * beside it: the ones that pass before the word comes back.
 *
 * Every cover is on its own spring with no bounce in it (damping is exactly
 * twice the root of the stiffness), and a spring that is sent somewhere new
 * mid-flight carries its speed along, so nothing ever stops and restarts.
 */

const TILE_W = 360;
const TILE_H = (TILE_W * 9) / 16;
const TILES = SHELF.flatMap((show) => Array.from({ length: DECK_DEPTH }, (_, r) => ({ show, r })));

/** How quickly each arrangement settles. The rush of videos is the slow one:
    it is there to be seen. */
const SPEED: Record<DeckScene, number> = { below: 7, show: 7, lesson: 7, watch: 7, back: 4, above: 5 };

export const Deck = memo(function Deck({
  scene,
  size,
  rows,
  picked,
}: {
  scene: DeckScene;
  size: SceneSize;
  rows: RowsBox;
  picked: ShowId | null;
}) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {TILES.map((tile) => (
        <Cover key={`${tile.show}${tile.r}`} tile={tile} scene={scene} size={size} rows={rows} picked={picked} />
      ))}
    </View>
  );
});

function Cover({
  tile,
  scene,
  size,
  rows,
  picked,
}: {
  tile: { show: ShowId; r: number };
  scene: DeckScene;
  size: SceneSize;
  rows: RowsBox;
  picked: ShowId | null;
}) {
  const seat = deckSeat(scene, tile, size, rows, picked);
  const x = useSharedValue(seat.x);
  const y = useSharedValue(seat.y);
  const w = useSharedValue(seat.w);
  const a = useSharedValue(seat.a);
  const o = useSharedValue(seat.o);
  /** Dealt show by show; every other move is one row moving together. */
  const wait = scene === 'show' && !picked ? SHELF.indexOf(tile.show) * 90 + tile.r * 30 : 0;
  const speed = SPEED[scene];
  useEffect(() => {
    const spring = { mass: 1, stiffness: speed * speed, damping: speed * 2 };
    x.value = withDelay(wait, withSpring(seat.x, spring));
    y.value = withDelay(wait, withSpring(seat.y, spring));
    w.value = withDelay(wait, withSpring(seat.w, spring));
    a.value = withDelay(wait, withSpring(seat.a, spring));
    o.value = withDelay(wait, withSpring(seat.o, spring));
  }, [seat.x, seat.y, seat.w, seat.a, seat.o, wait, speed, x, y, w, a, o]);
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, o.value)),
    transform: [
      { translateX: x.value - TILE_W / 2 },
      { translateY: y.value - TILE_H / 2 },
      { rotate: `${a.value}rad` },
      { scale: w.value / TILE_W },
    ],
  }));
  return (
    <Animated.View style={[styles.cover, { zIndex: deckDepth(tile, picked) }, style]}>
      <Art episodeId={COVERS[tile.show][tile.r]} size="sddefault" />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cover: {
    backgroundColor: '#161c19',
    borderRadius: 22,
    height: TILE_H,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    top: 0,
    width: TILE_W,
  },
});
