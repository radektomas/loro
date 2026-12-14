/**
 * Push one F5Bot alert email into getloro.app/reddit from this Mac, exactly
 * as the Gmail script would: `node scripts/reddit/ingest-email.mts <email.txt>`.
 * For catching up when the Apps Script isn't running.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { loadEnv } from '../lib/env.mts';
import { ingestAlert } from '../../app/api/_lib/redditIngest.ts';

loadEnv();
const file = process.argv[2];
if (!file) throw new Error('usage: node scripts/reddit/ingest-email.mts <email.txt|email.html>');
const raw = readFileSync(file, 'utf8');
const s = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const r = await ingestAlert(/<a\b/i.test(raw) ? { html: raw } : { text: raw }, s, process.env.OPENAI_API_KEY!);
console.log(r.status, JSON.stringify(r.body));
