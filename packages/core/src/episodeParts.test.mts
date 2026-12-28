import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupEpisodes, nextOnShelf, splitEpisode } from './episodeParts.ts';
import { collectionVideos } from './catalog/collectionVideos.ts';
import { collectionOf } from './collections.ts';
import type { Video } from './types.ts';

const cue = (start: number) => ({ start, end: start + 3, words: [{ text: 'hola', start, end: start + 1 }], translations: { en: 'hi' } });
const video = (id: string, n: number) =>
  ({ id, youtubeId: id, title: id, creator: 'x', cues: Array.from({ length: n }, (_, i) => cue(i * 10)), dictionary: {}, durationSeconds: n * 10 }) as unknown as Video;

test('parts share the clip, keep source times and lose no line', () => {
  const v = video('a', 10);
  const parts = splitEpisode(v, [{ end: 41, next: 'who?' }, { end: 100 }]);
  assert.deepEqual(parts.map((p) => p.id), ['a_p1', 'a_p2']);
  assert.deepEqual(parts.flatMap((p) => p.cues), v.cues);
  assert.equal(parts[1].youtubeId, 'a');
  assert.equal(parts[0].clip?.next, 'who?');
  assert.equal(parts[1].clip?.start, 49.7);
  assert.equal(parts[1].cues[0].start, 50);
  assert.equal(parts[0].clip?.end, 43.25);
  assert.equal(parts[0].durationSeconds, 43);
  assert.deepEqual(parts.map((p) => [p.clip?.part, p.clip?.of]), [[1, 2], [2, 2]]);
});

test('an intro before startAt belongs to no part', () => {
  const [first] = splitEpisode(video('a', 10), [{ end: 100 }], 25);
  assert.equal(first.cues[0].start, 30);
});

test('a part never runs into the next one', () => {
  const v = video('a', 4);
  v.cues[1].end = 25; // overlaps the next line, as auto-captions do
  const [one, two] = splitEpisode(v, [{ end: 20 }, { end: 40 }]);
  assert.ok(one.clip!.end <= two.cues[0].start);
});

test('a shelf groups back into episodes, and next crosses from one to the other', () => {
  const list = [...splitEpisode(video('a', 10), [{ end: 50 }, { end: 100 }]), video('b', 3)];
  assert.deepEqual(groupEpisodes(list).map((e) => [e.id, e.parts.length]), [['a', 2], ['b', 1]]);
  assert.equal(nextOnShelf(list, 'a_p1')?.id, 'a_p2');
  assert.equal(nextOnShelf(list, 'a_p2')?.id, 'b');
  assert.equal(nextOnShelf(list, 'b'), null);
});

test('the shipped shelves: unique ids, no episode over seven minutes', () => {
  assert.equal(new Set(collectionVideos.map((v) => v.id)).size, collectionVideos.length);
  for (const v of collectionVideos) {
    assert.ok((v.durationSeconds ?? 0) <= 420, `${v.id} runs ${v.durationSeconds}s`);
    assert.ok(collectionOf(v) !== 'reels');
    if (v.clip) assert.ok(v.clip.start < v.clip.end && v.cues.length > 20, v.id);
  }
});
