import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixNames, fixPhrases } from './captionFixes.mts';

const w = (s: string) => s.split(' ').map((text, i) => ({ text, start: i, end: i + 1 }));
const said = (words: { text: string }[]) => words.map((x) => x.text).join(' ');

test('a misspelt name is put right and keeps its punctuation', () => {
  assert.equal(said(fixNames(w('¡Uy, ¡Yudo, sabes'), { yudo: 'Judo' })), '¡Uy, ¡Judo, sabes');
});
test('a misheard phrase takes the same stretch of time', () => {
  const out = fixPhrases(w('¿me das misvidas? No'), [['misvidas', 'mis salvavidas?']]);
  assert.equal(said(out), '¿me das mis salvavidas? No');
  assert.equal(out[2].start, 2);
  assert.equal(out[3].end, 3);
  assert.equal(out[2].end, out[3].start);
});
test('an empty phrase drops the noise', () => {
  assert.equal(said(fixPhrases(w('otra vez. ¡Chajo! Bueno'), [['chajo', '']])), 'otra vez. Bueno');
});
test('a fix that matches nothing is an error', () => {
  assert.throws(() => fixPhrases(w('hola'), [['adiós', 'chao']]));
});
test('the same number of words keep their own times', () => {
  const words = [
    { text: 'conduzcas', start: 1, end: 2 },
    { text: 'Oye,', start: 23, end: 24 },
  ];
  assert.deepEqual(fixPhrases(words, [['conduzcas Oye,', 'conduzcas... Oye,']]), [
    { text: 'conduzcas...', start: 1, end: 2 },
    { text: 'Oye,', start: 23, end: 24 },
  ]);
});
