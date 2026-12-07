import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { learnStep, levelWordCount, rowStep } from './roadmap.ts';
import type { SavedWord } from './types.ts';

/** learnStep — the one "how far from learned" the road, card and feed read. */

function row(text: string, over: Partial<SavedWord> = {}): SavedWord {
  return {
    text,
    translation: `${text}-en`,
    videoId: 'vid',
    cueIndex: 0,
    source: 'user',
    savedAt: 0,
    state: 'new',
    box: 0,
    dueAt: 0,
    correct: 0,
    incorrect: 0,
    lastReviewedAt: null,
    learnedAt: null,
    ...over,
  };
}

describe('rowStep', () => {
  it('counts right answers on the way, capped below learned', () => {
    assert.equal(rowStep(row('a')), 0);
    assert.equal(rowStep(row('a', { state: 'learning', box: 1 })), 1);
    assert.equal(rowStep(row('a', { state: 'learning', box: 2 })), 2);
    assert.equal(rowStep(row('a', { state: 'learning', box: 5 })), 2);
  });
  it('a missed word is back at 0, a known word is learned', () => {
    assert.equal(rowStep(row('a', { state: 'lapsed', box: 2 })), 0);
    assert.equal(rowStep(row('a', { state: 'known', box: 3 })), 'learned');
  });
});

describe('learnStep', () => {
  it('is null for a word never saved', () => {
    assert.equal(learnStep('playa', [row('casa')]), null);
  });
  it('the least advanced copy speaks for the word', () => {
    const words = [
      row('playa', { videoId: 'a', state: 'learning', box: 2 }),
      row('Playa', { videoId: 'b', state: 'learning', box: 1 }),
    ];
    assert.equal(learnStep('playa', words), 1);
  });
  it('a miss on any copy shows as 0', () => {
    const words = [
      row('playa', { videoId: 'a', state: 'learning', box: 2 }),
      row('playa', { videoId: 'b', state: 'lapsed', box: 0 }),
    ];
    assert.equal(learnStep('playa', words), 0);
  });
  it('any known copy makes the word learned (it lives on the Learned face)', () => {
    const words = [
      row('playa', { videoId: 'a', state: 'lapsed' }),
      row('playa', { videoId: 'b', state: 'known', box: 3 }),
    ];
    assert.equal(learnStep('playa', words), 'learned');
  });
});

describe('levelWordCount', () => {
  const known = (text: string) => ({ text, translation: '', videoId: 'v', cueIndex: 0, at: 0 });
  it('counts blue words typed right toward the level (Radek, 2026-12-07: B)', () => {
    assert.equal(levelWordCount([], [known('playa'), known('casa')]), 2);
  });
  it('adds them to the learned saved words', () => {
    assert.equal(levelWordCount([row('perro', { state: 'known', box: 3 })], [known('playa')]), 2);
  });
  it('a word both learned and blue-known counts once', () => {
    assert.equal(levelWordCount([row('Playa', { state: 'known', box: 3 })], [known('playa'), known('playa')]), 1);
  });
});
