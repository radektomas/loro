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
  assert.equal(c?.url, 'https://www.reddit.com/r/Spanish/comments/1xyz99/some_title/k7q2zz/?context=3');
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
  const d = await draftReply({ ...match, subreddit: 'languagelearning' }, 'k', fakeOpenAI({ title: 't', snippet: 's', fit: 8, why: 'w', mention: true, draft: 'try Loro' }));
  assert.equal(d.mention, false);
  assert.equal(d.draft, '');
});

test('draftReply keeps a mention in any other sub and clamps fit', async () => {
  const d = await draftReply({ ...match, subreddit: 'whatshouldido' }, 'k', fakeOpenAI({ title: 't', snippet: 's', fit: 14, why: 'w', mention: true, draft: 'rewatch it — full disclosure, I made Loro' }));
  assert.equal(d.mention, true);
  assert.equal(d.fit, 10);
  assert.equal(d.draft, 'rewatch it, full disclosure, I made Loro');
});

// F5Bot's real free alert, 2026-12-14 (two of its lines kept, plus the footer)
const F5_TEXT = `F5Bot found something!

Keyword: "learn spanish"
  Reddit Comments (/r/WhatShouldIDo/): 'Can someone give me advice on how to learn Spanish, I'm desperate here!!' by Amie-88
    https://f5bot.com/url?u=https%3A%2F%2Fwww.reddit.com%2Fr%2FWhatShouldIDo%2Fcomments%2F1n4gab1%2Fc%2F19u4a3yfg6rq9%3Fcontext%3D3&i=104640746&h=4aa0b118
  Reddit Posts (/r/dreamingspanishcjerk/): 'How many hours it actually takes to learn Spanish' by CarlDilkington
    https://f5bot.com/url?u=https%3A%2F%2Fwww.reddit.com%2Fr%2Fdreamingspanishcjerk%2Fcomments%2F1yksj2a%2Fhow_many_hours_it_actually_takes_to_learn_spanish%2F&i=104640750&h=a283d093

Keyword: "spanish shows"
  Reddit Comments (/r/askspain/): 'How popular was the show “Los Serrano”' by yuhju
    https://f5bot.com/url?u=https%3A%2F%2Fwww.reddit.com%2Fr%2Faskspain%2Fcomments%2F1ykk323%2Fc%2F19u4b3wf4u4v8%3Fcontext%3D3&i=104640749&h=dc4baa0a

Keyword *learn spanish* has hit its daily limit and was paused. It will automatically turn back on in 24 hours.

Do you have comments or suggestions about F5Bot? Please hit reply and let me know what you think!
https://f5bot.com/disable-all?e=x&k=y&w=email`;

test("parseAlert reads F5Bot's real free alert: titles, 13-char comment ids, no bleed", () => {
  const ms = parseAlert({ text: F5_TEXT, html: '<p>html ignored when the text has threads</p>' });
  assert.equal(ms.length, 3);
  assert.deepEqual(
    ms.map((m) => [m.id, m.kind, m.subreddit, m.keyword]),
    [
      ['1n4gab1_19u4a3yfg6rq9', 'comment', 'whatshouldido', 'learn spanish'],
      ['1yksj2a', 'post', 'dreamingspanishcjerk', 'learn spanish'],
      ['1ykk323_19u4b3wf4u4v8', 'comment', 'askspain', 'spanish shows'],
    ]
  );
  assert.equal(ms[0].url, 'https://www.reddit.com/r/WhatShouldIDo/comments/1n4gab1/c/19u4a3yfg6rq9/?context=3');
  assert.equal(ms[0].title, "Can someone give me advice on how to learn Spanish, I'm desperate here!!");
  assert.equal(ms[2].title, 'How popular was the show “Los Serrano”');
  // each match sees its own title only, never the next one's or the footer
  assert.doesNotMatch(ms[0].context, /How many hours/);
  assert.doesNotMatch(ms[1].context, /Los Serrano|Keyword/);
  assert.doesNotMatch(ms[2].context, /daily limit|suggestions/);
});
