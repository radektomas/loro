/**
 * Reddit radar: read an F5Bot alert email, and draft Radek's reply to each
 * thread in it. Server-only (the drafting needs OPENAI_API_KEY).
 *
 * The email format is not ours, so the parser leans on the one thing that is
 * stable: Reddit thread URLs. Every reddit.com/r/<sub>/comments/<id>/… link in
 * the email (also when wrapped in a redirect) is one match; the text around it
 * goes to the model.
 *
 * F5Bot's free alert (seen 2026-12-14) is plain text, one match per two lines:
 *   Reddit Comments (/r/Miami/): 'Why is it acceptable to say…' by someone
 *     https://f5bot.com/url?u=https%3A%2F%2Fwww.reddit.com%2Fr%2FMiami%2Fcomments%2F1yke7ot%2Fc%2F19u49xy7kc8o0%3Fcontext%3D3&i=…
 * It shows only the post's title (for a comment match, the title of the post
 * the comment sits under), never what the person wrote.
 */

export type Match = {
  /** post id, or <post id>_<comment id> */
  id: string;
  url: string;
  subreddit: string;
  kind: 'post' | 'comment';
  /** email text around the link: the title and snippet are in here somewhere */
  context: string;
  keyword: string | null;
  /** the title, when the line above the link is F5Bot's "Reddit Posts (/r/x/): 'title' by user" */
  title?: string | null;
};

// ids end at a boundary so a 13-character comment id (19u49xy7kc8o0) is never cut short
const THREAD = /reddit\.com\/r\/([A-Za-z0-9_]{2,32})\/comments\/([a-z0-9]{4,16})(?=[/?#&\s"'<>]|$)(?:\/([^/?#\s"'<>)\]]*)(?:\/([a-z0-9]{4,16})(?=[/?#&\s"'<>]|$))?)?/i;
const ANY_URL = /https?:\/\/[^\s"'<>)\]]+/gi;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+|#39);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

/** HTML to plain text, keeping every link's target inline so text and links stay in order. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => ` ${inner} ${href} `)
      .replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

/** The Reddit thread a URL points at, also through redirect wrappers (?u=https%3A%2F%2Freddit…). */
export function threadOf(url: string): Omit<Match, 'context' | 'keyword' | 'title'> | null {
  let s = url;
  for (let i = 0; i < 3; i++) {
    const m = THREAD.exec(s);
    if (m) {
      const [, sub, postId, slug, commentId] = m;
      const subreddit = sub.toLowerCase();
      const post = postId.toLowerCase();
      const base = `https://www.reddit.com/r/${sub}/comments/${post}/${slug ? slug + '/' : ''}`;
      // a comment opens with its parents above it, so the thread around it is readable
      return commentId
        ? { id: `${post}_${commentId.toLowerCase()}`, url: `${base}${commentId.toLowerCase()}/?context=3`, subreddit, kind: 'comment' }
        : { id: post, url: base, subreddit, kind: 'post' };
    }
    try {
      const next = decodeURIComponent(s);
      if (next === s) break;
      s = next;
    } catch {
      break;
    }
  }
  return null;
}

/** The keyword F5Bot says it matched, if the text names one ("Keyword: spanish listening"). */
function keywordIn(text: string): string | null {
  const m = /keyword[s]?\s*[:\-]\s*["“']?([^"”'\n]{2,60})/i.exec(text);
  return m ? m[1].trim() : null;
}

/**
 * Every distinct Reddit thread in one alert email. The context for a match is
 * the text from the previous link to the next one, so whichever side of its
 * link F5Bot puts the title, it is inside.
 */
type Hit = { at: number; end: number; t: Omit<Match, 'context' | 'keyword' | 'title'> };
function hitsIn(text: string): Hit[] {
  const hits: Hit[] = [];
  for (const m of text.matchAll(ANY_URL)) {
    const t = threadOf(m[0]);
    if (t) hits.push({ at: m.index!, end: m.index! + m[0].length, t });
  }
  return hits;
}

/** F5Bot's match line: Reddit Posts (/r/sub/): 'title' by user */
const F5_LINE = /Reddit (?:Posts|Comments) \(\/r\/[^)]*\): '(.*)' by \S+\s*$/;
/** where one match's text ends: the next match line, a keyword header, or the footer */
const NEXT_BLOCK = /^\s*(?:Reddit (?:Posts|Comments) \(|Hacker News|Lobste|Keyword\b|Do you have comments|You are receiving)/im;

export function parseAlert(email: { text?: string | null; html?: string | null }): Match[] {
  // the plain text first: it is the format the parser was checked against
  let text = email.text ?? '';
  let hits = hitsIn(text);
  if (hits.length === 0 && email.html) {
    text = htmlToText(email.html);
    hits = hitsIn(text);
  }
  // the same thread is often linked twice (title + "view"); keep the spans of the first
  const out: Match[] = [];
  const seen = new Set<string>();
  let lastKeyword = keywordIn(text.slice(0, hits[0]?.at ?? text.length));
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    const before = text.slice(i > 0 ? hits[i - 1].end : 0, h.at);
    const after = text.slice(h.end, i + 1 < hits.length ? hits[i + 1].at : text.length);
    lastKeyword = keywordIn(before) ?? lastKeyword;
    if (seen.has(h.t.id)) continue;
    seen.add(h.t.id);
    // the title sits right next to its link; anything further up belongs to the previous match
    const lines = before.replace(ANY_URL, '').split('\n').map((l) => l.trim()).filter(Boolean);
    const near = lines.slice(-2).join('\n').slice(-400);
    const f5 = F5_LINE.exec(lines.at(-1) ?? '');
    const cut = NEXT_BLOCK.exec(after);
    const own = (cut ? after.slice(0, cut.index) : after).slice(0, 900);
    const context = `${near}\n[LINK]\n${own}`.replace(ANY_URL, '').replace(/\n{3,}/g, '\n\n').trim();
    out.push({ ...h.t, context, keyword: lastKeyword, title: f5 ? f5[1].trim() : null });
  }
  return out;
}

/**
 * Where a reply may NOT name Loro. Radek (2026-12-14): mention Loro whenever
 * someone asks how to learn Spanish, in any sub. The one exception is
 * r/languagelearning, which keeps app talk to its own threads. Add a sub here
 * when its rules ban self-promotion or a reply gets removed.
 */
export const NO_MENTION = new Set(['languagelearning']);

const LORO_FACTS = `Loro is an iPhone app (App Store name: "Loro - Learn by Listening"). It is a scrolling feed of short REAL Spanish video clips: street interviews, reels, celebrity interviews, cartoons like Peppa Pig, telenovela scenes. Every clip has word-by-word Spanish subtitles with the English line under it; you tap any word to see what it means and save it. Some words are blanked out and you type what you hear. Saved words come back in later videos. Free to try, then a subscription. iPhone only. Claim nothing beyond this (no AI tutor, no Android, no web app, no "free forever").`;

export function systemPrompt(): string {
  return `You help Radek find Reddit threads where he can genuinely help someone learning Spanish, and you draft his reply. Radek is a real person and a Spanish learner himself who learns from real Spanish videos, and he built Loro, an app for exactly that. He reads every thread and posts every reply by hand from his own account, so each reply must read like him: someone who has been there, not a brand.

${LORO_FACTS}

You get the text of an alert email around one Reddit link (marked [LINK]). Usually that is only the thread's TITLE: the alert does not show what anyone wrote. For a comment match ("Reddit Comments"), the keyword was in some comment under a post with that title, and you cannot see the comment. So judge fit on the title and subreddit alone, score low when the title doesn't show someone learning Spanish, and write the draft as a reply to the post's question (Radek reads the thread before posting and adjusts).

Return:
- title: the thread's title if the email shows it, else a short neutral summary (max 12 words).
- snippet: the person's own words beyond the title, copied from the email, max 300 characters. Empty if the email shows nothing beyond the title (the usual case). Never make words up.
- fit (0-10): how well a reply from Radek fits.
  9-10: they ask how to understand spoken or native Spanish, how to practise listening, or for apps/shows/videos/resources to learn Spanish.
  10: a self-promotion / "share your resources" thread in a Spanish-learning subreddit (e.g. r/Spanish's "Weekly Self-Promotion Mega Thread"). That is the one place Radek may post about Loro openly: set mention true and write a short top-level comment that presents Loro (what it is, who it's for, free to try then a subscription, asks for honest feedback) ending with this link: https://apps.apple.com/app/apple-store/id6799623319?pt=129194904&ct=reddit&mt=8
  6-8: they are learning Spanish and stuck on something where advice about listening, vocabulary or learning from real content genuinely helps.
  0-5: anything else: not about learning Spanish, native speakers chatting, teachers or apps promoting themselves, venting with no question, jokes, a thread in another language community, or anywhere a reply from an app maker would be unwelcome. Be strict: most matches score below 6.
- why: max 15 words on why it fits or not.
- mention: true when mentionAllowed is true AND the thread is about learning Spanish (how to learn it, how to understand it, how to practise, which apps/shows/resources to use). Otherwise false, and the draft must not name Loro or hint at an app at all.
- draft: the reply (empty string if fit < 6).

Rules for the draft:
- Answer what THEY asked, using the details they gave (their level, accent or country, what they tried, every question in the post). A reply that could be pasted under any thread is a bad reply.
- Give one or two concrete things they can do today. Pick what fits them, and vary it from reply to reply: techniques (re-watch the same short clip until it clicks, Spanish subtitles on, shadowing, 0.75x speed, write down what you hear then check) or free resources by name only when they fit (Dreaming Spanish, Easy Spanish, Españolistos, Coffee Break Spanish, Mexican creators like Luisito Comunica for Mexican Spanish, Spanish series on Netflix). Recommending other people's free things is what makes the reply trustworthy.
- In a self-promotion thread the whole comment is about Loro (rules below about answering a question don't apply there).
- Otherwise, if mention is true: one sentence near the end that names Loro and says plainly that Radek made it, in fresh words every time, describing the one thing about it that fits their problem. Never reuse a stock phrasing. No link, no "check it out", no price, no superlatives.
- Sound like a person on Reddit: casual, contractions, 2 to 5 sentences, under 90 words. No greeting, no sign-off, no "great question", no "I hope this helps", no emoji, no hashtags, no bullet points, no bold. Never use em dashes or en dashes. Never use: game-changer, seamless, immersive journey, unlock, elevate, dive in, delve, leverage, boost.
- You do not know Radek's own story, so write no personal experience at all: no "I had the same problem", "what helped me", "when I started", "after years of classes". Speak from general knowledge ("what usually works is…", "try…"). Never pretend to be a happy user of Loro.
- No exclamation marks. Starting in lower case is fine.
- If the match is a comment, reply to that comment, not to the post.
- If the thread is written in Spanish, reply in Spanish; otherwise English.`;
}

export type Draft = { title: string; snippet: string; fit: number; why: string; mention: boolean; draft: string };

const SCHEMA = {
  name: 'reddit_reply',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'snippet', 'fit', 'why', 'mention', 'draft'],
    properties: {
      title: { type: 'string' },
      snippet: { type: 'string' },
      fit: { type: 'integer' },
      why: { type: 'string' },
      mention: { type: 'boolean' },
      draft: { type: 'string' },
    },
  },
};

export const DRAFT_MODEL = 'gpt-4.1';

/** Dashes the model slips in anyway, swapped for what a person types. */
export function scrubDashes(s: string): string {
  return s.replace(/\s*[—–]\s*/g, ', ').replace(/,\s*,/g, ',');
}

export async function draftReply(m: Match, apiKey: string, fetchImpl: typeof fetch = fetch): Promise<Draft> {
  const mentionAllowed = !NO_MENTION.has(m.subreddit);
  const user = JSON.stringify({ subreddit: `r/${m.subreddit}`, kind: m.kind, url: m.url, keyword: m.keyword, title: m.title ?? null, mentionAllowed, emailText: m.context });
  const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: DRAFT_MODEL,
      temperature: 0.7,
      response_format: { type: 'json_schema', json_schema: SCHEMA },
      messages: [
        { role: 'system', content: systemPrompt() },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const d = JSON.parse(body.choices?.[0]?.message?.content ?? '{}') as Draft;
  const fit = Math.max(0, Math.min(10, Math.round(Number(d.fit) || 0)));
  const mention = Boolean(d.mention) && mentionAllowed;
  let draft = scrubDashes(String(d.draft ?? '').trim());
  // the model was told not to name Loro here; if it did anyway, the draft can't be trusted
  if (!mention && /\bloro\b/i.test(draft)) draft = '';
  return { title: String(d.title ?? '').trim(), snippet: String(d.snippet ?? '').trim(), fit, why: String(d.why ?? '').trim(), mention, draft };
}
