import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hookKey, hookStats, shortcodeOf, fmtTime, workerView, postTextOf } from '../../../lib/cutReels.ts';

test('hookKey ignores emoji, case and punctuation', () => {
  assert.equal(hookKey('How did you learn Spanish SO FAST? 😭'), hookKey('how did you learn spanish so fast??'));
  assert.notEqual(hookKey('How did you learn Spanish SO FAST?'), hookKey('How did you learn Spanish in ONE month?'));
});

test('shortcodeOf reads reel and post links, with or without a username', () => {
  assert.equal(shortcodeOf('https://www.instagram.com/reel/DQx1_ab-9Z/?igsh=abc'), 'DQx1_ab-9Z');
  assert.equal(shortcodeOf('https://www.instagram.com/loro.app/reel/DQx1/'), 'DQx1');
  assert.equal(shortcodeOf('https://instagram.com/p/C0ff33/'), 'C0ff33');
  assert.equal(shortcodeOf('not a link'), null);
  assert.equal(shortcodeOf(null), null);
});

test('hookStats judges a hook against its own account, not raw views', () => {
  const reels = [
    // big account: median 10k; "A" got 10k (1x)
    { account: 'loro.app', hook: 'A', views: 10000, status: 'posted' },
    { account: 'loro.app', hook: 'C', views: 10000, status: 'posted' },
    { account: 'loro.app', hook: 'C', views: 10000, status: 'posted' },
    // small account: median 1k; "B" got 3k (3x of its account) — fewer views, better hook
    { account: 'radek.spanish', hook: 'B 😭', views: 3000, status: 'posted' },
    { account: 'radek.spanish', hook: 'D', views: 1000, status: 'posted' },
    { account: 'radek.spanish', hook: 'D', views: 500, status: 'posted' },
    // cut but not posted yet, and a dropped one that must not count
    { account: 'radek.spanish', hook: 'E', views: null, status: 'review' },
    { account: 'radek.spanish', hook: 'F', views: null, status: 'dropped' },
  ] as const;
  const s = hookStats(reels.map((r) => ({ ...r })));
  assert.equal(s[0].hook, 'B 😭');
  assert.equal(s[0].avgMultiple, 3);
  assert.deepEqual(s[0].best, { views: 3000, account: 'radek.spanish' });
  assert.equal(s.find((x) => x.hook === 'A')!.avgMultiple, 1);
  const e = s.find((x) => x.hook === 'E')!;
  assert.equal(e.used, 1);
  assert.equal(e.measured, 0);
  assert.equal(e.avgMultiple, null);
  assert.equal(s[s.length - 1].hook, 'E');
  assert.equal(s.find((x) => x.hook === 'F'), undefined);
});

test('fmtTime', () => {
  assert.equal(fmtTime(4.25), '0:04.3');
  assert.equal(fmtTime(0), '0:00.0');
  assert.equal(fmtTime(61), '1:01.0');
});

test('workerView: a chat is watching only while its heartbeat is fresh', () => {
  const now = Date.parse('2026-11-11T12:00:00Z');
  const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
  assert.equal(workerView(null, now), 'offline');
  assert.equal(workerView({ state: 'watching', noteIds: [], at: at(1) }, now), 'watching');
  assert.equal(workerView({ state: 'watching', noteIds: [], at: at(5) }, now), 'offline');
  assert.equal(workerView({ state: 'working', noteIds: ['a'], at: at(10) }, now), 'working');
  assert.equal(workerView({ state: 'working', noteIds: ['a'], at: at(60) }, now), 'offline'); // chat closed mid-recut
});

test('hookStats uses each reel\'s own multiple when the route has one (the same number as /marketing)', () => {
  const s = hookStats([
    { account: 'loro.app', hook: 'A', views: 100, status: 'posted', multiple: 3 },
    { account: 'loro.app', hook: 'A', views: 9000, status: 'posted', multiple: 1 },
    { account: 'loro.app', hook: 'B', views: 50, status: 'posted', multiple: 0.5 },
  ]);
  assert.equal(s.find((h) => h.hook === 'A')!.avgMultiple, 2);
  assert.equal(s.find((h) => h.hook === 'B')!.avgMultiple, 0.5);
});

test('postTextOf reads the paste-in-Instagram text from a job, or null', () => {
  assert.deepEqual(postTextOf({ post: { hook: 'How did you learn Spanish SO FAST?', lines: ['ummm by scrolling', '', 3, 'and tapping words'] } }), {
    hook: 'How did you learn Spanish SO FAST?',
    lines: ['ummm by scrolling', 'and tapping words'],
    caption: null,
  });
  assert.deepEqual(postTextOf({ post: { hook: 'Just a hook', caption: 'Comment "SPANISH" 📲\n\n#learnspanish' } }), {
    hook: 'Just a hook',
    lines: [],
    caption: 'Comment "SPANISH" 📲\n\n#learnspanish',
  });
  assert.equal(postTextOf({ post: { hook: 'h', caption: '  ' } })?.caption, null);
  assert.equal(postTextOf({ post: { hook: '  ' } }), null);
  assert.equal(postTextOf({ hook: 'burned-in text reel' }), null);
  assert.equal(postTextOf(null), null);
});
