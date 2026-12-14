import type { SupabaseClient } from '@supabase/supabase-js';
import { draftReply, parseAlert, type Draft, type Match } from './redditRadar.ts';
import { MIN_FIT } from '../../../lib/redditThreads.ts';

/** Drafts per email at most: a flood of matches means a keyword is too broad, not 50 replies to write. */
const MAX_PER_EMAIL = 25;
const PARALLEL = 4;

type Result = { status: number; body: Record<string, unknown> };
const res = (body: Record<string, unknown>, init?: { status: number }): Result => ({ status: init?.status ?? 200, body });

/**
 * One F5Bot alert email into loro_reddit_threads: each thread not seen before
 * gets a drafted reply; one that doesn't fit is kept as 'filtered' so it is
 * never drafted twice. Shared by /api/reddit/ingest and
 * scripts/reddit/ingest-email.mts.
 */
export async function ingestAlert(body: { id?: string; text?: string; html?: string }, s: SupabaseClient, apiKey: string): Promise<Result> {
  const matches = parseAlert(body);
  if (matches.length === 0) return res({ found: 0, drafted: 0, kept: 0 });

  const { data: known, error } = await s.from('loro_reddit_threads').select('id').in('id', matches.map((m) => m.id));
  if (error) return res({ error: error.message }, { status: 500 });
  const seen = new Set((known ?? []).map((r) => String(r.id)));
  const todo = matches.filter((m) => !seen.has(m.id)).slice(0, MAX_PER_EMAIL);

  const done: { m: Match; d: Draft }[] = [];
  const failed: string[] = [];
  for (let i = 0; i < todo.length; i += PARALLEL) {
    const batch = todo.slice(i, i + PARALLEL);
    const results = await Promise.allSettled(batch.map((m) => draftReply(m, apiKey)));
    results.forEach((r, j) => (r.status === 'fulfilled' ? done.push({ m: batch[j], d: r.value }) : failed.push(`${batch[j].id}: ${String(r.reason).slice(0, 200)}`)));
  }

  if (done.length > 0) {
    const rows = done.map(({ m, d }) => ({
      id: m.id,
      url: m.url,
      subreddit: m.subreddit,
      kind: m.kind,
      title: m.title || d.title || null,
      snippet: d.snippet || null,
      keyword: m.keyword,
      fit: d.fit,
      why: d.why || null,
      mention: d.mention,
      draft: d.draft || null,
      status: d.fit >= MIN_FIT && d.draft ? 'new' : 'filtered',
      email_id: body.id ?? null,
    }));
    const { error: e2 } = await s.from('loro_reddit_threads').upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
    if (e2) return res({ error: e2.message }, { status: 500 });
  }

  const kept = done.filter(({ d }) => d.fit >= MIN_FIT && d.draft).length;
  if (failed.length > 0) return res({ error: 'Some drafts failed.', failed, drafted: done.length, kept }, { status: 502 });
  return res({ found: matches.length, drafted: done.length, kept });
}
