/**
 * Loro — the onboarding scene's layout, checked without a phone.
 *
 * The covers fly between screens on numbers alone, so the ways this goes wrong
 * (a cover left on screen, the word coming back in another show, the gap under
 * the keyboard, a subtitle that is not what is said) are all plain arithmetic.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { collectionVideos } from '../packages/core/src/catalog/collectionVideos.ts';
import { COLLECTIONS } from '../packages/core/src/collections.ts';
import { LESSONS } from '../apps/mobile/src/onboarding/scene/moments.ts';
import {
  BACK_AT, COVERS, DECK_DEPTH, SHELF, WALL_COLUMNS, coverSize,
  deckDepth, deckSeat, sceneSize, showOrder, showSlot, videoRect, videoSize, wallColumns, type ShowId,
} from '../apps/mobile/src/onboarding/scene/layout.ts';

const PHONES = {
  'iPhone SE': sceneSize(375, 667, 20, 0),
  'iPhone 13 mini': sceneSize(375, 812, 50, 34),
  'iPhone 15': sceneSize(393, 852, 59, 34),
  'iPhone 16 Pro Max': sceneSize(440, 956, 62, 34),
};
const TILES = SHELF.flatMap((show) => Array.from({ length: DECK_DEPTH }, (_, r) => ({ show, r })));
const PICKS: (ShowId | null)[] = [null, ...SHELF];
const rowsOf = (s: (typeof PHONES)['iPhone SE']) => ({ y: s.top + 150, height: s.height - s.top - 150 - s.bottom });

test('the shows are the app’s shelves, in the app’s order', () => {
  assert.deepEqual(COLLECTIONS.filter((c) => c.episodes).map((c) => c.id), [...SHELF]);
});

test('every show has enough covers and none is listed twice', () => {
  const all = SHELF.flatMap((k) => COVERS[k]);
  assert.equal(new Set(all).size, all.length);
  for (const k of SHELF) assert.ok(COVERS[k].length >= DECK_DEPTH, k);
  for (const id of all) assert.match(id, /^[\w-]{11}$/);
});

test('the wall is even, has every show, and no cover sits under its twin', () => {
  const showOf = (id: string) => SHELF.find((k) => COVERS[k].includes(id));
  const columns = wallColumns();
  assert.equal(columns.length, WALL_COLUMNS);
  assert.equal(new Set(columns.map((c) => c.length)).size, 1);
  for (const c of columns) {
    c.forEach((id, i) => assert.notEqual(id, c[(i + 1) % c.length]));
  }
  assert.deepEqual(new Set(columns.flat().map(showOf)), new Set(SHELF));
});

for (const [name, s] of Object.entries(PHONES)) {
  test(`${name}: waiting covers are out of sight`, () => {
    for (const t of TILES) {
      for (const picked of PICKS) {
        const below = deckSeat('below', t, s, rowsOf(s), picked);
        assert.ok(below.y - (below.w * 9) / 32 > s.height);
        const above = deckSeat('above', t, s, rowsOf(s), picked);
        assert.ok(above.y + (above.w * 9) / 32 < 0);
      }
    }
  });

  test(`${name}: four show rows fit without touching`, () => {
    const rows = rowsOf(s);
    assert.ok(showSlot(s).h < rows.height / 4, `${showSlot(s).h} in ${rows.height / 4}`);
  });

  test(`${name}: the word returns in another episode of the same show`, () => {
    for (const picked of SHELF) {
      const centred = (scene: 'lesson' | 'watch' | 'back') =>
        TILES.filter((t) => {
          const seat = deckSeat(scene, t, s, rowsOf(s), picked);
          return seat.o > 0 && Math.abs(seat.x - s.width / 2) < 1;
        });
      assert.deepEqual(centred('lesson'), [{ show: picked, r: 0 }]);
      assert.deepEqual(centred('watch'), [{ show: picked, r: 0 }]);
      assert.deepEqual(centred('back'), [{ show: picked, r: BACK_AT }]);
      for (const t of TILES) if (t.show !== picked) assert.equal(deckSeat('back', t, s, rowsOf(s), picked).o, 0);
    }
  });

  test(`${name}: the video is as big as YouTube asks and lies on its cover`, () => {
    const v = videoRect(s);
    assert.ok(v.width >= 200 && v.height >= 199.99, `${v.width} x ${v.height}`);
    assert.ok(v.left >= 0 && v.left + v.width <= s.width + 0.01);
    const seat = deckSeat('watch', { show: 'bob', r: 0 }, s, rowsOf(s), 'bob');
    assert.ok(Math.abs(seat.y - (v.top + v.height / 2)) < 0.01 && seat.w < v.width && seat.w > v.width - 4);
    assert.ok(coverSize(s).w <= s.width - 40 + 0.01);
    // The title, the meaning and the letters under it (WordLesson.tsx).
    const keyboard = s.bottom > 12 ? 345 : 265;
    assert.ok(s.top + videoSize(s).h + 106 <= s.height - keyboard, 'the gap must clear the keyboard');
  });
}

const bare = (t: string) => t.toLowerCase().replace(/[^\p{L}]/gu, '');
for (const show of SHELF) {
  test(`${show}: the lesson's lines are the episodes' own subtitles`, () => {
    const { word, tap, back, heard } = LESSONS[show];
    assert.notEqual(tap.entry, back.entry);
    // The covers under the videos are those episodes' own.
    assert.equal(COVERS[show][0], tap.entry.slice(0, 11));
    assert.equal(COVERS[show][BACK_AT], back.entry.slice(0, 11));
    for (const m of [tap, back]) {
      const entry = collectionVideos.find((v) => v.id === m.entry);
      assert.ok(entry, m.entry);
      assert.equal(entry.youtubeId, m.youtubeId);
      const tokens = entry.cues.flatMap((c) => c.words);
      m.words.forEach((x) => {
        assert.ok(
          tokens.some((t) => bare(t.text) === bare(x.text) && Math.abs(t.start - x.at) < 0.02),
          `${m.entry}: ${x.text} at ${x.at}`
        );
      });
      assert.equal(bare(m.words[m.target].text), word);
      assert.ok(m.from < m.words[0].at && m.to > m.words[m.words.length - 1].at);
    }
    // The word is heard first, then it stops: where the feed holds a blank
    // (planEntry in feed/recall.ts, CUE_END_PAD_S).
    const at = back.words[back.target].at;
    const cue = collectionVideos
      .find((v) => v.id === back.entry)!
      .cues.find((c) => c.words.some((t) => Math.abs(t.start - at) < 0.02))!;
    const said = cue.words.find((t) => Math.abs(t.start - at) < 0.02)!;
    assert.ok(Math.abs(heard - Math.min(cue.end - 0.12, said.end)) < 0.005, `${heard}`);
    assert.ok(heard - at > 0.3, 'the word is heard');
  });
}

test('their own cover lies on top of every other', () => {
  for (const picked of SHELF) {
    const top = [...TILES].sort((a, b) => deckDepth(b, picked) - deckDepth(a, picked))[0];
    assert.deepEqual(top, { show: picked, r: 0 });
  }
  assert.deepEqual(showOrder('bob'), ['bob', 'peppa', 'caso', 'bluey']);
});
