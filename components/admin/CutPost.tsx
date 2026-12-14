'use client';

/**
 * /cut → Post (Radek, 2026-12-14): the text-free reels, one card each, in the
 * order to post them. On the phone he goes card by card: Save to phone, open
 * Instagram, paste the hook, paste the lines, back here, ✓ Posted, next card.
 *
 * The text is never burned in: Instagram's own text (Instagram Sans, drawn on
 * top of the video) can't be matched by a render and Instagram's API can't add
 * it, so the reel stays clean and the words ride along as copyable text.
 *
 * Only the current card (the first one not posted yet) fetches its video ahead
 * of time, so the Save tap opens the iOS share sheet straight away.
 */
import { useMemo, useState } from 'react';
import { SaveToPhone } from './SaveToPhone';
import { DASH } from '@/components/admin/RadekDashboard';
import type { CutReel, CutStatus } from '@/lib/cutReels';

type Api = <T>(path: string, init?: RequestInit) => Promise<{ ok: true; data: T } | { ok: false; error: string }>;

/** Order to post: oldest batch first, then by slot. */
function postOrder(a: CutReel, b: CutReel) {
  return a.batch.localeCompare(b.batch) || a.account.localeCompare(b.account) || a.slot - b.slot;
}

export function CutPost({ reels, api, reload }: { reels: CutReel[]; api: Api; reload: () => Promise<void> }) {
  const withText = useMemo(() => reels.filter((r) => r.post && r.status !== 'dropped'), [reels]);
  const toPost = useMemo(() => withText.filter((r) => r.status !== 'posted').sort(postOrder), [withText]);
  const posted = useMemo(
    () =>
      withText
        .filter((r) => r.status === 'posted')
        .sort((a, b) => (b.postedAt ?? '').localeCompare(a.postedAt ?? ''))
        .slice(0, 12),
    [withText]
  );
  const [showPosted, setShowPosted] = useState(false);

  if (withText.length === 0) {
    return (
      <p className="rounded-2xl p-8 text-center text-sm" style={{ background: DASH.card, border: `1px solid ${DASH.line}`, color: DASH.muted }}>
        Nothing to post yet. Drop clips into the green REELS folders (me + demo) and tell Claude “cut the reels”: each reel
        shows up here with its hook and lines to copy.
      </p>
    );
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <p className="text-sm" style={{ color: DASH.muted }}>
        {toPost.length === 0 ? 'All posted. ' : `${toPost.length} to post. `}
        Save the video, paste the hook, the lines and the caption in Instagram, then tap ✓ Posted.
      </p>
      {toPost.map((r, i) => (
        <PostCard key={r.id + ':' + r.version} reel={r} current={i === 0} api={api} reload={reload} />
      ))}
      {posted.length > 0 && (
        <div className="grid gap-3">
          <button onClick={() => setShowPosted((v) => !v)} className="justify-self-start text-sm font-semibold" style={{ color: DASH.muted }}>
            {showPosted ? '▾' : '▸'} Posted · {posted.length}
          </button>
          {showPosted && posted.map((r) => <PostCard key={r.id + ':' + r.version} reel={r} current={false} api={api} reload={reload} />)}
        </div>
      )}
    </div>
  );
}

function PostCard({ reel, current, api, reload }: { reel: CutReel; current: boolean; api: Api; reload: () => Promise<void> }) {
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const post = reel.post!;
  const isPosted = reel.status === 'posted';

  const setStatus = async (status: CutStatus) => {
    setBusy(true);
    setErr(null);
    const r = await api('/api/cut', { method: 'PATCH', body: JSON.stringify({ id: reel.id, status }) });
    if (!r.ok) setErr(r.error);
    await reload();
    setBusy(false);
  };

  return (
    <section
      className="grid min-w-0 grid-cols-1 gap-4 rounded-2xl p-4 sm:grid-cols-[150px_minmax(0,1fr)]"
      style={{
        background: DASH.card,
        border: `${current ? 2 : 1}px solid ${current ? DASH.green : DASH.line}`,
        opacity: isPosted ? 0.7 : 1,
      }}
    >
      <div className="flex min-w-0 gap-4 sm:block">
        <button
          onClick={() => setPlaying(true)}
          className="relative w-[120px] shrink-0 overflow-hidden rounded-xl bg-black sm:w-[150px]"
          style={{ aspectRatio: '9 / 16' }}
          aria-label="Play the reel"
        >
          {playing && reel.videoUrl ? (
            <video src={reel.videoUrl} className="absolute inset-0 h-full w-full object-cover" autoPlay controls playsInline />
          ) : (
            <>
              {reel.posterUrl && <img src={reel.posterUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />}
              <span className="absolute inset-0 flex items-center justify-center text-3xl" style={{ color: 'rgba(255,255,255,.85)' }}>
                ▶
              </span>
            </>
          )}
        </button>
        <div className="grid min-w-0 content-start gap-2 sm:mt-3">
          <p className="text-xs font-semibold" style={{ color: DASH.muted }}>
            @{reel.account} · {reel.batch} #{reel.slot}
          </p>
          {reel.videoUrl && (
            <SaveToPhone url={reel.videoUrl} fileName={`${reel.account} ${reel.batch} ${String(reel.slot).padStart(2, '0')}.mp4`} preload={current} />
          )}
        </div>
      </div>

      <div className="grid min-w-0 content-start gap-2">
        <CopyRow label="Hook" text={post.hook} big />
        {post.lines.map((l, i) => (
          <CopyRow key={i} label={`Line ${i + 1}`} text={l} />
        ))}
        {post.caption && <CopyRow label="Caption" text={post.caption} />}
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {isPosted ? (
            <button
              onClick={() => void setStatus('review')}
              disabled={busy}
              className="rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
              style={{ background: DASH.card, border: `1px solid ${DASH.line}`, color: DASH.muted }}
            >
              Undo posted
            </button>
          ) : (
            <button
              onClick={() => void setStatus('posted')}
              disabled={busy}
              className="rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-50"
              style={{ background: DASH.blue, color: DASH.page }}
            >
              {busy ? 'Saving…' : '✓ Posted'}
            </button>
          )}
          {err && <span className="text-xs" style={{ color: DASH.red }}>{err}</span>}
        </div>
      </div>
    </section>
  );
}

/** One piece of text with a Copy button; the button says Copied for a moment. */
function CopyRow({ label, text, big = false }: { label: string; text: string; big?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // older iOS without the async clipboard: copy through a selected textarea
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
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-xl p-3" style={{ background: DASH.page, border: `1px solid ${DASH.line}` }}>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: DASH.faint }}>
          {label}
        </p>
        <p className={`whitespace-pre-wrap break-words ${big ? 'text-base font-bold' : 'text-sm'}`} style={{ color: DASH.ink }}>
          {text}
        </p>
      </div>
      <button
        onClick={() => void copy()}
        className="shrink-0 rounded-lg px-3 py-2 text-sm font-bold"
        style={{ background: copied ? DASH.greenSoft : DASH.card, border: `1px solid ${copied ? DASH.green : DASH.line}`, color: copied ? DASH.green : DASH.ink }}
      >
        {copied ? '✓ Copied' : 'Copy'}
      </button>
    </div>
  );
}
