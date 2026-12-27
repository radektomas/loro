import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickTourReturn, returningSurfaces, returnsElsewhere } from './tourWord.ts';
import type { SavedWord, Video } from './types.ts';

function video(id: string, cues: string[][], over: Record<string, unknown> = {}): Video {
  return {
    id,
    youtubeId: `yt-${id}`,
    cues: cues.map((words, ci) => ({
      start: ci * 5,
      end: ci * 5 + 5,
      translations: {},
      words: words.map((text, wi) => ({ text, start: ci * 5 + wi * 0.5, end: ci * 5 + wi * 0.5 + 0.4 })),
    })),
    dictionary: {},
    ...over,
  } as unknown as Video;
}
const NOW = 1_000_000_000;
function saved(text: string, videoId: string, over: Partial<SavedWord> = {}): SavedWord {
  return {
    text, videoId, translation: '', cueIndex: 0, box: 0, state: 'new',
    savedAt: NOW, dueAt: NOW + 60_000, source: 'user', ...over,
  } as SavedWord;
}

describe('returningSurfaces', () => {
  const filler = Array.from({ length: 9 }, (_, i) => video(`f${i}`, [['para', `solo${i}`]]));
  const videos = [video('a', [['para', 'mucha', 'gente']]), video('b', [['Gente,', 'para', 'sol']]), video('c', [['sol', 'hoy']]), ...filler];
  const r = returningSurfaces(videos);
  it('keeps a word two videos say, whatever its case or punctuation', () => assert.ok(r.has('gente')));
  it('drops one-video, short and very common words', () => {
    assert.ok(!r.has('mucha'));
    assert.ok(!r.has('sol'));
    assert.ok(!r.has('para'));
  });
  it('ignores clips the feed cannot play and mumbled words', () => {
    const mumble = video('m', [['playa']]);
    mumble.cues[0].words[0].end = mumble.cues[0].words[0].start + 0.1;
    const got = returningSurfaces([video('x', [['playa', 'noche']]), mumble, video('y', [['noche']], { youtubeId: undefined })]);
    assert.equal(got.size, 0);
  });
  it('never offers a name', () => {
    const v = video('n', [['Carlos']], { dictionary: { carlos: { lemma: 'Carlos', pos: 'name', glosses: { en: 'Carlos' } } } });
    assert.ok(!returnsElsewhere(v, 'Carlos', new Set(['carlos'])));
  });
  it('offers nouns, verbs and adjectives only', () => {
    const word = (w: string, pos: string) =>
      returnsElsewhere(video('n', [[w]], { dictionary: { [w]: { lemma: w, pos, glosses: { en: 'x' } } } }), w, new Set([w]));
    assert.ok(word('gente', 'noun'));
    assert.ok(word('nuevo', 'adj'));
    assert.ok(!word('este', 'pronoun'));
    assert.ok(!word('siempre', 'adv'));
    assert.ok(!word('nunca', 'adverb'));
    assert.ok(!returnsElsewhere(video('n', [['gente']]), 'gente', new Set(['gente'])), 'no meaning to show');
  });
});

describe('pickTourReturn', () => {
  const a = video('a', [['mucha', 'gente']]);
  const b = video('b', [['hola'], ['mucha', 'gente']]);
  const c = video('c', [['gente']]);
  it('lands in another video, on the word, though the save is not due yet', () => {
    const got = pickTourReturn([a, b], [saved('gente', 'a')], new Set(), NOW);
    assert.equal(got?.landing.videoId, 'b');
    assert.equal(got?.landing.startsAt, 5.5);
    assert.equal(got?.landing.willBlank, true);
  });
  it('prefers a video not watched, and takes a watched one over nothing', () => {
    assert.equal(pickTourReturn([a, b, c], [saved('gente', 'a')], new Set(['b']), NOW)?.landing.videoId, 'c');
    assert.equal(pickTourReturn([a, b], [saved('gente', 'a')], new Set(['a', 'b']), NOW)?.landing.videoId, 'b');
  });
  it('takes the newest save that can return', () => {
    const words = [saved('gente', 'a'), saved('hola', 'z', { savedAt: NOW + 5 }), saved('nunca', 'a', { savedAt: NOW + 9 })];
    assert.equal(pickTourReturn([a, b], words, new Set(), NOW)?.word.text, 'hola');
  });
  it('is null when only the source video says it, and for deck words', () => {
    assert.equal(pickTourReturn([a], [saved('gente', 'a')], new Set(), NOW), null);
    assert.equal(pickTourReturn([a, b], [saved('gente', 'a', { source: 'deck' })], new Set(), NOW), null);
  });
});
