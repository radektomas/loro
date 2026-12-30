import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countWall, median, outcomeOf, stepLines } from '../components/admin/firstRunMath.ts';

const row = (appVersion: string | null, step: string, stepOrder: number, installs: number, medianSecs: number | null = 5) =>
  ({ appVersion, step, stepOrder, installs, medianSecs });
const wall = (over: object = {}) => ({
  appVersion: '2.1.0', startedAt: '2026-12-30T10:00:00Z', wallViews: 1, secsToTap: null, tapsYear: 0, tapsMonth: 0,
  sheetsClosed: 0, sheetSecs: null, xTaps: 0, offerSeen: false, offerTaps: 0, bought: null, boughtTrial: false,
  boughtOffer: false, failed: false, noPrices: false, restoreTried: false, reason: null, note: null, ...over,
});

test('a screen whose number moved between versions is one line, added up', () => {
  const lines = stepLines([
    row(null, 'hook', 0, 72), row(null, 'show', 3, 10), row(null, 'lessonIntro', 3, 51, 2), row(null, 'lessonIntro', 4, 8, 9),
    row(null, 'topics', 6, 49), row(null, 'frequency', 7, 56), row(null, 'paywall_shown', 100, 55),
  ], null);
  assert.deepEqual(lines.map((l) => l.step), ['hook', 'show', 'lessonIntro', 'topics', 'frequency', 'paywall_shown']);
  assert.equal(lines[2].installs, 59);
  assert.equal(lines[2].medianSecs, 2);
});

test('a screen only some versions have takes no part in the drop-off', () => {
  const lines = stepLines([
    row(null, 'hook', 0, 72), row(null, 'show', 3, 10), row(null, 'lessonIntro', 4, 59), row(null, 'topics', 6, 49),
    row(null, 'frequency', 7, 56), row(null, 'paywall_shown', 100, 50), row(null, 'purchase_started', 101, 40),
  ], null);
  const at = Object.fromEntries(lines.map((l) => [l.step, l]));
  assert.equal(at.show.partial, true);
  assert.equal(at.topics.partial, true);
  assert.equal(at.lessonIntro.lost, 13);
  assert.equal(at.frequency.lost, 3);
  assert.equal(at.paywall_shown.lost, 6);
  assert.equal(at.purchase_started.lost, 0);
});

test('only the asked version is read', () => {
  const lines = stepLines([row('2.1.0', 'hook', 0, 11), row(null, 'hook', 0, 72), row('1.9.12', 'hook', 0, 9)], '2.1.0');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].installs, 11);
});

test('everyone who saw the wall stops in exactly one place', () => {
  const rows = [
    wall({ tapsYear: 1, bought: 'ANNUAL', boughtTrial: true, sheetsClosed: 1, xTaps: 2, offerSeen: true }),
    wall({ tapsYear: 2, sheetsClosed: 2, xTaps: 4, offerSeen: true }),
    wall({ xTaps: 6, offerSeen: true }),
    wall(),
    wall({ tapsMonth: 1, failed: true }),
  ];
  assert.deepEqual(rows.map(outcomeOf), ['bought', 'sheet', 'x', 'nothing', 'failed']);
  const c = countWall(rows);
  assert.equal(Object.values(c.outcomes).reduce((a, b) => a + b, 0), c.saw);
  assert.equal(c.tapped, 3);
  assert.equal(c.x, 3);
  assert.equal(c.xEach, 4);
});

test('a skipped question is not an answer; the middle of nothing is nothing', () => {
  assert.equal(countWall([wall({ reason: 'skipped' }), wall({ reason: 'price' })]).answered, 1);
  assert.equal(median([null]), null);
  assert.equal(median([4, 2]), 3);
});
