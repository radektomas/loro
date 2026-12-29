/**
 * WHERE EVERY COVER SITS, ON EVERY SCREEN. Numbers only, no React: the layers
 * (Wall.tsx, Deck.tsx) animate towards what this file says, and
 * scripts/onboarding-scene.test.mts checks it under plain node.
 *
 * The covers are YouTube's own pictures, loaded by episode id the way Home
 * loads them (feed/EpisodeArt.tsx). None are packed into the app.
 */

/** The ids are the shelves' own (packages/core collections.ts). */
export type ShowId = 'peppa' | 'caso' | 'bob' | 'bluey';

/** The shelf order in the app, the same for everyone. */
export const SHELF: readonly ShowId[] = ['peppa', 'caso', 'bob', 'bluey'];

export const COVERS: Record<ShowId, readonly string[]> = {
  // The first and the third of each show are the lesson's two episodes
  // (moments.ts): the row of covers passes from one to the other.
  peppa: [
    'wknTDXPpcE0', '77W8yxN_b94', 'UFV7XljO82s', 'K_92cr4xhsc', 'OpF9IqtFgg4', 'd4cOEmYJZn8',
    'IiemNIJyNJQ', 'hoqMHu2Hb3s', 'A2XrdcKYtfc',
  ],
  caso: ['L41nc2p5_LM', 'wuicgznv4-E', 'mTxcazYEuaU'],
  bob: [
    'FkCfBz4O38g', 'jyENXeJBYPQ', '0LLdoglIFcI', 'MXZhc3ydXlg', 'kQis4eGywJE',
    'JUcUfyrD1dw', 'z7lgl0GlHdE',
  ],
  bluey: [
    'jc508Y76xb8', '3ueUox9OHQA', 'NsRXkUs06mM', 'x-JbBCTsp6w', 'CpcWbwwLHkg',
    'o0Tw5of3kas', 'XLO-DH5jTPM', 'ud-XAjK-D_4', 'WpOaFfzT7Yo',
  ],
};

export type Seat = {
  /** The cover's centre. */
  x: number;
  y: number;
  /** Its width; covers are 16:9. */
  w: number;
  /** Tilt, in radians. */
  a: number;
  /** Opacity. */
  o: number;
};

/** What the window gives the scene. */
export type SceneSize = {
  width: number;
  height: number;
  /** Where a screen's content starts, under the progress bar. */
  top: number;
  /** Room kept under the button. */
  bottom: number;
  /** Small phones (iPhone SE) get tighter spacing. */
  compact: boolean;
};

export function sceneSize(width: number, height: number, insetTop: number, insetBottom: number): SceneSize {
  return { width, height, top: insetTop + 58, bottom: insetBottom + 12, compact: height < 700 };
}

export const SIDE = 20;
const RATIO = 9 / 16;

// ------------------------------------------------------------ the wall

/** How many times each show appears on the wall. Caso Cerrado has three
    pictures, so its six repeat. */
const ON_WALL: Record<ShowId, number> = { peppa: 9, bluey: 8, bob: 7, caso: 6 };
export const WALL_COLUMNS = 3;
export const WALL_GAP = 12;
/** The wall leans a little, like posters photographed from the side. */
export const WALL_TILT = -0.19;

/** Three columns of cover ids, shows dealt in turn so neighbours differ. */
export function wallColumns(): string[][] {
  const left = { ...ON_WALL };
  const dealt: string[] = [];
  const total = SHELF.reduce((n, k) => n + ON_WALL[k], 0);
  while (dealt.length < total) {
    for (const k of ['peppa', 'bluey', 'bob', 'caso'] as const) {
      if (left[k] === 0) continue;
      const n = ON_WALL[k] - left[k];
      dealt.push(COVERS[k][n % COVERS[k].length]);
      left[k] -= 1;
    }
  }
  const columns: string[][] = Array.from({ length: WALL_COLUMNS }, () => []);
  dealt.forEach((id, i) => columns[i % WALL_COLUMNS].push(id));
  return columns;
}

// ------------------------------------------------------------ the deck

/** The deck is three covers per show: a small pile on the show screen, a row
    of videos in the lesson. */
export const DECK_DEPTH = 3;

/** Their show first, then the others in shelf order. */
export function showOrder(show: ShowId | null): ShowId[] {
  return show ? [show, ...SHELF.filter((k) => k !== show)] : [...SHELF];
}

/** The lesson's big cover, on the first two lesson screens. */
export function coverSize(s: SceneSize): { w: number; h: number } {
  const w = Math.min(s.width - SIDE * 2, (s.height * (s.compact ? 0.21 : 0.27)) / RATIO);
  return { w, h: w * RATIO };
}

/**
 * The video on the two hands-on screens. YouTube asks for a player of at least
 * 200 by 200, so it is the same on every phone and never shrinks for the
 * keyboard: the words under it are what sits tight.
 */
export function videoSize(s: SceneSize): { w: number; h: number } {
  const w = Math.min(s.width, Math.max(200 / RATIO, coverSize(s).w));
  return { w, h: w * RATIO };
}

/** Where the player goes: exactly over the cover (Deck). */
export function videoRect(s: SceneSize): { left: number; top: number; width: number; height: number } {
  const { w, h } = videoSize(s);
  return { left: (s.width - w) / 2, top: s.top, width: w, height: h };
}

/** The small cover in one row of the show screen. */
export function showSlot(s: SceneSize): { w: number; h: number } {
  const w = Math.min(s.width * 0.48, 196, (s.height * 0.142) / RATIO);
  return { w, h: w * RATIO };
}

/** How far along the row the word comes back: two episodes later, always in
    the same show (Radek, 2026-12-29). */
export const BACK_AT = 2;

/** `lesson` is the screen before the lesson, `watch` and `back` its two. */
export type DeckScene = 'below' | 'show' | 'lesson' | 'watch' | 'back' | 'above';

/** The box the four show rows share, measured by the show screen. */
export type RowsBox = { y: number; height: number };

export function deckSeat(
  scene: DeckScene,
  tile: { show: ShowId; r: number },
  s: SceneSize,
  rows: RowsBox,
  picked: ShowId | null
): Seat {
  const shelf = SHELF.indexOf(tile.show);
  if (scene === 'below') {
    return { x: s.width * 0.3, y: s.height + 160 + shelf * 60, w: s.width * 0.5, a: 0, o: 1 };
  }
  if (scene === 'show') {
    const slot = showSlot(s);
    const row = rows.height / SHELF.length;
    const r = tile.r;
    return {
      x: SIDE + slot.w / 2 + [0, 5, -4][r],
      y: rows.y + row * (shelf + 0.5) + [0, -6, -7][r],
      w: slot.w * [1, 0.95, 0.93][r],
      a: [0, 0.05, -0.05][r],
      // A pile that dims shows only its front cover, never one through another.
      o: !picked || picked === tile.show ? 1 : r === 0 ? 0.2 : 0,
    };
  }
  // The lesson's row: three episodes of their show. The other shows are gone.
  const mine = tile.show === (picked ?? SHELF[0]);
  const box = scene === 'watch' || scene === 'back' ? videoSize(s) : coverSize(s);
  const at = scene === 'back' ? BACK_AT : 0;
  // Far enough apart that the next one is just off the screen.
  const pitch = Math.max(box.w + 18, (s.width + box.w) / 2 + 6);
  return {
    x: s.width / 2 + (mine ? tile.r - at : 1 + tile.r) * pitch,
    y: scene === 'above' ? -240 : s.top + box.h / 2,
    // A hair smaller than the video over it, so no edge of it shows.
    w: scene === 'watch' || scene === 'back' ? box.w - 3 : box.w,
    a: 0,
    o: mine ? 1 : 0,
  };
}

/** Which cover lies on top: the front of each pile, then the lesson's row. */
export function deckDepth(tile: { show: ShowId; r: number }, picked: ShowId | null): number {
  return 30 - (tile.r * SHELF.length + showOrder(picked).indexOf(tile.show));
}
