'use client';

/**
 * /reddit (Radek, 2026-12-14): Reddit threads where someone is stuck on what
 * Loro helps with, each with a drafted reply. On the phone he goes card by
 * card: Copy & open (copies the reply, opens the thread in the Reddit app),
 * paste, post, back here, ✓ Posted.
 *
 * The page only warns, it never blocks: past DAILY_CAP replies a day, or a
 * second reply in the same subreddit, starts to read as a campaign.
 */
import { useMemo, useState } from 'react';
import { DASH } from '@/components/admin/RadekDashboard';
import { DAILY_CAP, type RedditData, type RedditStatus, type RedditThread } from '@/lib/redditThreads';

type Api = <T>(path: string, init?: RequestInit) => Promise<{ ok: true; data: T } | { ok: false; error: string }>;

function ago(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

/** Copy that also works on older iOS without the async clipboard. */
function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    return;
  }
  fallbackCopy(text);
}
function fallbackCopy(text: string) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  document.execCommand('copy');
  ta.remove();
}

export function RedditRadar({ data, api, reload }: { data: RedditData; api: Api; reload: () => Promise<void> }) {
  const open = useMemo(() => data.threads.filter((t) => t.status === 'new'), [data]);
  const done = useMemo(() => data.threads.filter((t) => t.status !== 'new'), [data]);
  const postedCount = Object.values(data.postedToday).reduce((a, b) => a + b, 0);
  const [showDone, setShowDone] = useState(false);
  const over = postedCount >= DAILY_CAP;

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <div
        className="rounded-xl p-3 text-sm"
        style={{ background: over ? 'rgba(251,146,60,0.14)' : DASH.card, border: `1px solid ${over ? DASH.orange : DASH.line}`, color: over ? DASH.orange : DASH.muted }}
      >
        {over
          ? `${postedCount} replies in the last 24 h. That's the limit: more starts to look like a campaign. Come back tomorrow.`
          : `${postedCount} of ${DAILY_CAP} replies in the last 24 h. Read the thread before you post, and tweak the draft so it answers them.`}
      </div>

      {open.length === 0 ? (
        <p className="rounded-2xl p-8 text-center text-sm" style={{ background: DASH.card, border: `1px solid ${DASH.line}`, color: DASH.muted }}>
          No threads waiting. F5Bot emails new matches to Gmail, and they show up here within about 15 minutes.
        </p>
      ) : (
        open.map((t) => <ThreadCard key={t.id} t={t} sameSubToday={data.postedToday[t.subreddit] ?? 0} api={api} reload={reload} />)
      )}

      {done.length > 0 && (
        <div className="grid gap-3">
          <button onClick={() => setShowDone((v) => !v)} className="justify-self-start text-sm font-semibold" style={{ color: DASH.muted }}>
            {showDone ? '▾' : '▸'} Posted and skipped ({done.length})
          </button>
          {showDone &&
            done.map((t) => (
              <div key={t.id} className="flex min-w-0 items-center gap-3 rounded-xl p-3 text-sm" style={{ background: DASH.card, border: `1px solid ${DASH.line}` }}>
                <span className="shrink-0 font-bold" style={{ color: t.status === 'posted' ? DASH.green : DASH.faint }}>
                  {t.status === 'posted' ? '✓' : '–'}
                </span>
                <a href={t.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate" style={{ color: DASH.ink }}>
                  r/{t.subreddit} · {t.title ?? t.url}
                </a>
                <button onClick={() => void setStatus(api, reload, t.id, 'new')} className="shrink-0 text-xs font-semibold" style={{ color: DASH.muted }}>
                  Undo
                </button>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

async function setStatus(api: Api, reload: () => Promise<void>, id: string, status: RedditStatus) {
  const r = await api('/api/reddit', { method: 'PATCH', body: JSON.stringify({ id, status }) });
  if (!r.ok) alert(r.error);
  await reload();
}

function ThreadCard({ t, sameSubToday, api, reload }: { t: RedditThread; sameSubToday: number; api: Api; reload: () => Promise<void> }) {
  const [draft, setDraft] = useState(t.draft ?? '');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const saveDraft = async () => {
    if (draft === (t.draft ?? '')) return;
    const r = await api('/api/reddit', { method: 'PATCH', body: JSON.stringify({ id: t.id, draft }) });
    if (!r.ok) alert(r.error);
  };
  const mark = async (status: RedditStatus) => {
    setBusy(true);
    await saveDraft();
    await setStatus(api, reload, t.id, status);
    setBusy(false);
  };

  return (
    <section className="grid min-w-0 gap-3 rounded-2xl p-4" style={{ background: DASH.card, border: `1px solid ${DASH.line}`, boxShadow: `0 8px 24px ${DASH.shadow}` }}>
      <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: DASH.muted }}>
        <span className="font-bold" style={{ color: DASH.ink }}>
          r/{t.subreddit}
        </span>
        <span>· {t.kind === 'comment' ? 'reply to a comment' : 'post'}</span>
        <span>· found {ago(t.foundAt)}</span>
        {t.fit != null && (
          <span className="rounded-full px-2 py-0.5 font-bold" style={{ background: DASH.greenSoft, color: DASH.green }}>
            fit {t.fit}/10
          </span>
        )}
        <span className="rounded-full px-2 py-0.5 font-bold" style={{ background: t.mention ? DASH.blueSoft : DASH.inset, color: t.mention ? DASH.blue : DASH.muted }}>
          {t.mention ? 'mentions Loro' : 'help only'}
        </span>
      </div>

      {t.title && <h2 className="text-base font-bold leading-snug">{t.title}</h2>}
      {t.snippet && (
        <p className="whitespace-pre-wrap break-words border-l-2 pl-3 text-sm" style={{ borderColor: DASH.line, color: DASH.muted }}>
          {t.snippet}
        </p>
      )}
      {t.why && (
        <p className="text-xs" style={{ color: DASH.faint }}>
          Why: {t.why}
        </p>
      )}
      {sameSubToday > 0 && (
        <p className="text-xs font-semibold" style={{ color: DASH.orange }}>
          You already replied in r/{t.subreddit} in the last 24 h. Better to leave this one for tomorrow.
        </p>
      )}

      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void saveDraft()}
        rows={5}
        aria-label="Draft reply"
        className="w-full rounded-xl p-3 text-sm leading-relaxed outline-none"
        style={{ background: DASH.page, border: `1px solid ${DASH.line}`, color: DASH.ink }}
      />

      <div className="flex flex-wrap gap-2">
        {/* a real link so iOS hands it to the Reddit app; the tap copies the reply on the way out */}
        <a
          href={t.url}
          target="_blank"
          rel="noreferrer"
          onClick={() => {
            copyText(draft);
            setCopied(true);
            void saveDraft();
          }}
          className="rounded-lg px-4 py-2.5 text-sm font-bold"
          style={{ background: DASH.green, color: DASH.page }}
        >
          {copied ? '✓ Copied, open again' : 'Copy reply & open thread'}
        </a>
        <button
          disabled={busy}
          onClick={() => void mark('posted')}
          className="rounded-lg px-4 py-2.5 text-sm font-bold disabled:opacity-50"
          style={{ background: DASH.card, border: `1px solid ${DASH.green}`, color: DASH.green }}
        >
          ✓ Posted
        </button>
        <button
          disabled={busy}
          onClick={() => void mark('skipped')}
          className="rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
          style={{ color: DASH.muted }}
        >
          Skip
        </button>
      </div>
    </section>
  );
}
