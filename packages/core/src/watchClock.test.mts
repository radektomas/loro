import test from 'node:test';
import assert from 'node:assert/strict';
import { WatchClock } from './watchClock.ts';

test('pauses are left out', () => {
  const c = new WatchClock();
  c.play(0);
  c.pause(4000);
  c.play(60_000);
  c.pause(63_000);
  assert.equal(c.take(90_000), 7);
});

test('a second play does not restart the count', () => {
  const c = new WatchClock();
  c.play(0);
  c.play(5000);
  assert.equal(c.take(8000), 8);
});

test('take starts over, and keeps running across a change of part', () => {
  const c = new WatchClock();
  c.play(0);
  assert.equal(c.take(10_000), 10);
  assert.equal(c.take(12_000), 2);
  c.pause(13_000);
  assert.equal(c.take(50_000), 1);
  assert.equal(c.take(60_000), 0);
});
