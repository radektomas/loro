/**
 * Try the radar's parser and drafts on one email, without touching the
 * database: `node scripts/reddit/try-draft.mts <email.html|email.txt>`.
 * Use it to tune the prompt against a real F5Bot email.
 */
import { readFileSync } from 'node:fs';
import { loadEnv } from '../lib/env.mts';
import { draftReply, parseAlert } from '../../app/api/_lib/redditRadar.ts';

loadEnv();
const file = process.argv[2];
if (!file) throw new Error('usage: node scripts/reddit/try-draft.mts <email.html|email.txt>');
const raw = readFileSync(file, 'utf8');
const matches = parseAlert(/<a\b/i.test(raw) ? { html: raw } : { text: raw });
console.log(`${matches.length} thread(s)\n`);
for (const m of matches) {
  const d = await draftReply(m, process.env.OPENAI_API_KEY!);
  console.log(`── r/${m.subreddit} ${m.kind} ${m.url}\n   keyword: ${m.keyword ?? '-'}\n   ${d.title}\n   "${d.snippet}"\n   fit ${d.fit} · ${d.mention ? 'MENTIONS LORO' : 'help only'} · ${d.why}\n\n${d.draft || '(no draft)'}\n`);
}
