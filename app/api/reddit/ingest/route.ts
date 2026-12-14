import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { getServiceRole } from '../../_lib/serviceRole';
import { ingestAlert } from '../../_lib/redditIngest';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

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

  const r = await ingestAlert(body, getServiceRole(), apiKey);
  return NextResponse.json(r.body, { status: r.status });
}
