import { NextResponse } from 'next/server';
import { requireAdmin } from '../_lib/requireAdmin';
import { getServiceRole } from '../_lib/serviceRole';
import { threadFromRow, type RedditData, type RedditStatus } from '@/lib/redditThreads';

export const dynamic = 'force-dynamic';

/**
 * GET /api/reddit — the threads waiting for a reply (best fit first), plus the
 * recent posted/skipped ones and how many replies went out in the last 24 h.
 * Admins only.
 */
export async function GET(req: Request) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status });
  const s = getServiceRole();
  const [open, recent] = await Promise.all([
    s.from('loro_reddit_threads').select('*').eq('status', 'new').order('fit', { ascending: false }).order('found_at', { ascending: false }).limit(100),
    s.from('loro_reddit_threads').select('*').in('status', ['posted', 'skipped']).order('updated_at', { ascending: false }).limit(40),
  ]);
  if (open.error) return NextResponse.json({ error: open.error.message }, { status: 500 });
  if (recent.error) return NextResponse.json({ error: recent.error.message }, { status: 500 });

  const threads = [...(open.data ?? []), ...(recent.data ?? [])].map(threadFromRow);
  const since = Date.now() - 24 * 3600 * 1000;
  const postedToday: Record<string, number> = {};
  for (const t of threads) {
    if (t.status === 'posted' && t.postedAt && Date.parse(t.postedAt) >= since) postedToday[t.subreddit] = (postedToday[t.subreddit] ?? 0) + 1;
  }
  return NextResponse.json({ threads, postedToday } satisfies RedditData);
}

/** PATCH /api/reddit {id, status?, draft?} — mark a thread posted/skipped/new, or save an edited draft. */
export async function PATCH(req: Request) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status });
  const body = (await req.json().catch(() => null)) as { id?: string; status?: RedditStatus; draft?: string } | null;
  if (!body?.id) return NextResponse.json({ error: 'Send {id}.' }, { status: 400 });
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.status) {
    if (!['new', 'posted', 'skipped'].includes(body.status)) return NextResponse.json({ error: 'Bad status.' }, { status: 400 });
    patch.status = body.status;
    patch.posted_at = body.status === 'posted' ? new Date().toISOString() : null;
  }
  if (typeof body.draft === 'string') patch.draft = body.draft;
  const { error } = await getServiceRole().from('loro_reddit_threads').update(patch).eq('id', body.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
