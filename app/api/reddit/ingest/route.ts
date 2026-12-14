import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { getServiceRole } from '../../_lib/serviceRole';
import { draftReply, parseAlert, type Draft, type Match } from '../../_lib/redditRadar';
import { MIN_FIT } from '@/lib/redditThreads';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Drafts per email at most: a flood of matches means a keyword is too broad, not 50 replies to write. */
const MAX_PER_EMAIL = 25;
const PARALLEL = 4;

function secretOk(req: Request): boolean {
  const want = process.env.RADAR_INGEST_SECRET;
  const got = req.headers.get('x-radar-secret');
  if (!want || !got) return false;
  const a = Buffer.from(want);
  const b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * POST /api/reddit/ingest — one F5Bot alert email, sent by the Apps Script in
 * Radek's Gmail (scripts/reddit/f5bot-to-loro.gs). Body: {id, text, html}.
 *
 * Each thread not seen before gets a drafted reply; a thread that doesn't fit
 * is kept as 'filtered' so it is never drafted twice. If any draft fails the
 * route answers 502 and the script sends the email again on its next run:
 * the threads that did go through are skipped then.
 */
export async function POST(req: Request) {
  if (!secretOk(req)) return NextResponse.json({ error: 'Bad secret.' }, { status: 401 });
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: 'OPENAI_API_KEY is not set.' }, { status: 503 });

  const body = (await req.json().catch(() => null)) as { id?: string; text?: string; html?: string } | null;
  if (!body || (!body.text && !body.html)) return NextResponse.json({ error: 'Send {id, text, html}.' }, { status: 400 });

  const matches = parseAlert(body);
  if (matches.length === 0) return NextResponse.json({ found: 0, drafted: 0, kept: 0 });

  const s = getServiceRole();
  const { data: known, error } = await s.from('loro_reddit_threads').select('id').in('id', matches.map((m) => m.id));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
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
      title: d.title || null,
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
    if (e2) return NextResponse.json({ error: e2.message }, { status: 500 });
  }

  const kept = done.filter(({ d }) => d.fit >= MIN_FIT && d.draft).length;
  if (failed.length > 0) return NextResponse.json({ error: 'Some drafts failed.', failed, drafted: done.length, kept }, { status: 502 });
  return NextResponse.json({ found: matches.length, drafted: done.length, kept });
}
