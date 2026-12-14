import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftReply, htmlToText, parseAlert, scrubDashes, threadOf } from './redditRadar.ts';

test('threadOf reads posts, comments and redirect-wrapped links', () => {
  assert.deepEqual(threadOf('https://www.reddit.com/r/LearnSpanish/comments/1abcde/cant_understand_natives/'), {
    id: '1abcde',
    url: 'https://www.reddit.com/r/LearnSpanish/comments/1abcde/cant_understand_natives/',
    subreddit: 'learnspanish',
    kind: 'post',
  });
  const c = threadOf('https://old.reddit.com/r/Spanish/comments/1xyz99/some_title/k7q2zz/?context=3');
  assert.equal(c?.id, '1xyz99_k7q2zz');
  assert.equal(c?.kind, 'comment');
  assert.equal(c?.url, 'https://www.reddit.com/r/Spanish/comments/1xyz99/some_title/k7q2zz/');
  const r = threadOf('https://f5bot.com/url?u=https%3A%2F%2Fwww.reddit.com%2Fr%2Fduolingo%2Fcomments%2F1qqqqq%2Ftitle%2F&i=9');
  assert.equal(r?.id, '1qqqqq');
  assert.equal(r?.subreddit, 'duolingo');
  assert.equal(threadOf('https://www.reddit.com/r/learnspanish/'), null);
  assert.equal(threadOf('https://f5bot.com/unsubscribe'), null);
});

test('parseAlert finds each thread once, with the text on both sides of its link', () => {
  const html = `<p>Reddit Posts</p>
    <p>Keyword: understand native spanish</p>
    <p><a href="https://www.reddit.com/r/learnspanish/comments/1aaaaa/how_do_i/">How do I understand native speakers?</a><br>
    I can read fine but when people talk fast I&#39;m lost &amp; confused</p>
    <p><a href="https://www.reddit.com/r/learnspanish/comments/1aaaaa/how_do_i/">view</a></p>
    <p>Keyword: spanish listening</p>
    <p><a href="https://www.reddit.com/r/Spanish/comments/1bbbbb/x/c0ffee/">Comment in r/Spanish</a><br>my spanish listening is awful</p>`;
  const ms = parseAlert({ html, text: 'ignored when html is there' });
  assert.equal(ms.length, 2);
  assert.equal(ms[0].id, '1aaaaa');
  assert.match(ms[0].context, /How do I understand native speakers\?/);
  assert.match(ms[0].context, /I'm lost & confused/);
  assert.equal(ms[0].keyword, 'understand native spanish');
  assert.doesNotMatch(ms[0].context, /https?:/);
  assert.equal(ms[1].id, '1bbbbb_c0ffee');
  assert.equal(ms[1].kind, 'comment');
  assert.equal(ms[1].keyword, 'spanish listening');
  assert.match(ms[1].context, /listening is awful/);
});

test('parseAlert falls back to the plain text, and an email with no threads gives nothing', () => {
  const text = 'r/learnspanish: Best shows?\nhttps://www.reddit.com/r/learnspanish/comments/1ccccc/best_shows/\nany shows for beginners';
  const ms = parseAlert({ text });
  assert.equal(ms.length, 1);
  assert.match(ms[0].context, /Best shows\?/);
  assert.match(ms[0].context, /any shows for beginners/);
  assert.deepEqual(parseAlert({ text: 'Please confirm your email https://f5bot.com/confirm?x=1' }), []);
});

test('htmlToText keeps link targets inline and decodes entities', () => {
  assert.equal(htmlToText('<a href="https://a.b/c">go</a> &quot;x&quot;'), 'go https://a.b/c "x"');
});

test('scrubDashes swaps em and en dashes for commas', () => {
  assert.equal(scrubDashes('watch it twice — then shadow it'), 'watch it twice, then shadow it');
  assert.equal(scrubDashes('a – b'), 'a, b');
  assert.equal(scrubDashes('well-known'), 'well-known');
});

const fakeOpenAI = (out: object) =>
  (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }))) as unknown as typeof fetch;

const match = { id: '1aaaaa', url: 'https://www.reddit.com/r/x/comments/1aaaaa/t/', kind: 'post' as const, context: '', keyword: null };

test('draftReply never lets Loro into a sub where mentions are off', async () => {
  const d = await draftReply({ ...match, subreddit: 'mexicocity' }, 'k', fakeOpenAI({ title: 't', snippet: 's', fit: 8, why: 'w', mention: true, draft: 'try Loro' }));
  assert.equal(d.mention, false);
  assert.equal(d.draft, '');
});

test('draftReply keeps an allowed mention and clamps fit', async () => {
  const d = await draftReply({ ...match, subreddit: 'learnspanish' }, 'k', fakeOpenAI({ title: 't', snippet: 's', fit: 14, why: 'w', mention: true, draft: 'rewatch it — full disclosure, I made Loro' }));
  assert.equal(d.mention, true);
  assert.equal(d.fit, 10);
  assert.equal(d.draft, 'rewatch it, full disclosure, I made Loro');
});
