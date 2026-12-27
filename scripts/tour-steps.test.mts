import assert from 'node:assert/strict';
import { it } from 'node:test';
import { resumeStep } from '../apps/mobile/src/tour/steps.ts';

it('resumes every stored step, old and new', () => {
  const want = { off: 'off', blank: 'blank', save: 'save', words: 'words', wordsHere: 'words', wordsTrain: 'words', map: 'words', back: 'done', done: 'done', junk: 'off' };
  for (const [raw, step] of Object.entries(want)) assert.equal(resumeStep(raw), step, raw);
  assert.equal(resumeStep(null), 'off');
});
