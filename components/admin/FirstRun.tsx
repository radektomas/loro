'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { FirstRunWallRow, FirstRunWindow } from '@/lib/analytics';
import { DASH, REASON_LABEL } from './RadekDashboard';
import {
  NEW_FIRST_RUN,
  cmpVersion,
  countWall,
  isWallStep,
  outcomeOf,
  stepLines,
  type Outcome,
} from './firstRunMath';

/**
 * THE FIRST RUN, SCREEN BY SCREEN (Radek, 2026-11-10: "a section where I
 * can track the numbers just like in the artifact"; 2026-12-30: "so I see
 * where people drop off on the new wall"). Every onboarding screen in the
 * order the app shows it, then the wall on its own: what people do there,
 * where each of them stops, and the last ones one by one.
 *
 * Read per app version on purpose: each change ships in a build, so the way
 * to see whether it worked is that build against the ones before it.
 */
const NAMES: Record<string, string> = {
  hook: 'First screen',
  motivation: 'Why Spanish',
  selfLevel: 'Level',
  show: 'Which show',
  lessonIntro: 'Lesson intro',
  tapWord: 'Tap the word',
  wordBack: 'Type it back',
  topics: 'What they watch',
  frequency: 'Pace',
  fluencyGoal: 'Fluency goal',
  planBuild: 'Plan build',
  planReady: 'Boarding pass',
  handoff: 'Handoff',
  taste: 'Taste reel',
  paywall: 'Paywall (in flow)',
  paywall_shown: 'Saw the paywall',
  purchase_started: 'Tapped the button',
  purchase_cancelled: 'Closed Apple’s sheet',
  exit_offer_shown: 'Saw the 50% offer',
  purchase_completed: 'Trial or purchase',
  paywall_feedback: 'Said what holds them back',
};
const SIDE = new Set(['purchase_cancelled', 'exit_offer_shown', 'paywall_feedback']);

const fmt = new Intl.NumberFormat('en-GB');
const pct = (n: number, d: number): string => (d > 0 ? `${Math.round((n / d) * 100)}%` : '');

function secs(s: number | null): string {
  if (s == null) return '';
  if (s < 60) return `${Math.round(s)}\u00a0s`;
  return `${Math.floor(s / 60)}\u00a0m ${Math.round(s % 60)}\u00a0s`;
}

// --------------------------------------------------------------- the phone

/**
 * The screens of 2.1.0, rendered from the app's own code (react-native-web)
 * and saved as pictures in public/first-run/2.1. Apple's sheet cannot be
 * rendered, so it is drawn over the wall and says so. When the onboarding or
 * the wall change, take new pictures into a new folder.
 */
const SHOTS: { step: string; img: string; sheet?: boolean }[] = [
  ...['hook', 'motivation', 'selfLevel', 'show', 'lessonIntro', 'tapWord', 'wordBack', 'frequency', 'fluencyGoal', 'planBuild', 'planReady'].map(
    (step) => ({ step, img: step })
  ),
  { step: 'paywall_shown', img: 'wall' },
  { step: 'purchase_started', img: 'wall', sheet: true },
  { step: 'exit_offer_shown', img: 'offer' },
  { step: 'monthly', img: 'monthly' },
  { step: 'paywall_feedback', img: 'feedback' },
];
/** Rows that share another row's picture. */
const SAME_SHOT: Record<string, string> = { purchase_cancelled: 'purchase_started', purchase_completed: 'purchase_started' };
const SHOT_NAMES: Record<string, string> = { ...NAMES, purchase_started: 'Apple’s sheet', monthly: 'Monthly picked' };

function Phone({ at, onStep }: { at: string; onStep: (step: string) => void }) {
  const found = SHOTS.findIndex((s) => s.step === (SAME_SHOT[at] ?? at));
  const i = Math.max(0, found);
  const shot = SHOTS[i];
  const button: CSSProperties = { background: DASH.track, color: DASH.ink };
  return (
    <div className="mx-auto w-full max-w-[340px]">
      <div className="relative overflow-hidden rounded-[36px]" style={{ aspectRatio: '393 / 852', border: `6px solid ${DASH.track}`, background: '#0a0d0b' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/first-run/2.1/${shot.img}.webp`} alt={SHOT_NAMES[shot.step] ?? shot.step} className="block h-full w-full" />
        {shot.sheet && (
          <div className="absolute inset-0 flex items-end" style={{ background: 'rgba(0,0,0,0.55)' }}>
            <div className="w-full rounded-t-3xl px-5 pb-8 pt-5 text-sm" style={{ background: '#1c1c1e', color: '#f2f2f7' }}>
              <div className="font-semibold">Loro, 1 year</div>
              <div className="mt-1" style={{ color: '#aeaeb2' }}>7 days free, then $59.99 per year</div>
              <div className="mt-6 text-center font-semibold">Confirm with the side button</div>
              <div className="mt-3 text-center text-xs" style={{ color: '#8e8e93' }}>Apple’s sheet, drawn here (not a screenshot)</div>
            </div>
          </div>
        )}
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <button className="rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-40" style={button} disabled={i === 0} onClick={() => onStep(SHOTS[i - 1].step)}>
          Back
        </button>
        <span className="text-center text-xs font-semibold" style={{ color: DASH.muted }}>{SHOT_NAMES[shot.step] ?? shot.step}</span>
        <button className="rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-40" style={button} disabled={i === SHOTS.length - 1} onClick={() => onStep(SHOTS[i + 1].step)}>
          Next
        </button>
      </div>
    </div>
  );
}

/** The onboarding and wall before 2.1.0: the hand-built replica, which tells
    this page where it is and is told where to go. */
const OLD_PREVIEW = '/first-run/preview.html?embed';

function OldPhone({ at, onStep }: { at: string; onStep: (step: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const told = useRef<string | null>(null);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow) return;
      if (e.data?.type !== 'loro-at' || typeof e.data.step !== 'string') return;
      told.current = e.data.step;
      onStep(e.data.step);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onStep]);
  useEffect(() => {
    if (at === told.current) return;
    frame.current?.contentWindow?.postMessage({ type: 'loro-goto', step: at }, window.location.origin);
  }, [at]);
  return (
    <div className="mx-auto w-full max-w-[440px]">
      <iframe ref={frame} src={OLD_PREVIEW} title="The first run before 2.1.0" className="block h-[1010px] w-full rounded-2xl" style={{ background: '#070908', border: 0 }} />
    </div>
  );
}

// --------------------------------------------------------------- the table

function Line({
  name, note, n, of, side, color, lost, worst, last, before, active, onClick,
}: {
  name: string; note?: string; n: number; of: number; side?: boolean; color: string; lost?: number; worst?: boolean;
  last: string; before?: string; active: boolean; onClick?: () => void;
}) {
  return (
    <tr onClick={onClick} className={onClick ? 'cursor-pointer' : undefined} style={{ borderTop: `1px solid ${DASH.line}`, background: active ? DASH.greenSoft : undefined }}>
      <td className="py-2 pr-3" style={{ color: side ? DASH.muted : DASH.ink, paddingLeft: side ? 24 : 8 }}>
        {side ? '↳ ' : ''}{name}
        {note && <span className="block text-xs" style={{ color: DASH.faint }}>{note}</span>}
      </td>
      <td className="py-2 pr-3 font-semibold tabular-nums">{fmt.format(n)}</td>
      <td className="hidden py-2 pr-3 sm:table-cell">
        <div className="h-2 rounded-full" style={{ background: DASH.track }}>
          <div className="h-2 rounded-full" style={{ width: `${of > 0 ? Math.min(100, (100 * n) / of) : 0}%`, background: side ? DASH.faint : color }} />
        </div>
      </td>
      <td className="py-2 text-right tabular-nums" style={{ color: DASH.muted }}>{pct(n, of)}</td>
      {before !== undefined && <td className="py-2 text-right tabular-nums" style={{ color: DASH.faint }}>{before}</td>}
      <td className="py-2 text-right tabular-nums">
        {lost ? (
          <span className="rounded-md px-1.5 py-0.5 text-xs font-semibold" style={{ background: worst ? DASH.redSoft : 'transparent', color: worst ? DASH.red : DASH.muted }}>
            −{lost}
          </span>
        ) : null}
      </td>
      <td className="py-2 pl-2 pr-2 text-right tabular-nums" style={{ color: DASH.muted }}>{last}</td>
    </tr>
  );
}

function Head({ cells }: { cells: string[] }) {
  return (
    <thead>
      <tr className="text-xs" style={{ color: DASH.faint }}>
        {cells.map((c, i) => (
          <th key={i} className={`pb-2 font-medium ${i > 2 ? 'text-right' : 'text-left'} ${i === 2 ? 'hidden w-[26%] sm:table-cell' : i > 2 ? 'pl-2' : i === 0 ? 'pl-2' : ''}`}>{c}</th>
        ))}
      </tr>
    </thead>
  );
}

// ---------------------------------------------------------------- the wall

const OUTCOMES: Outcome[] = ['bought', 'sheet', 'x', 'nothing', 'failed'];
const outcomeLook = (o: Outcome): { label: string; color: string } =>
  ({
    bought: { label: 'Started a trial or bought', color: DASH.green },
    sheet: { label: 'Opened Apple’s sheet, didn’t buy', color: DASH.orange },
    x: { label: 'Only tapped the ✕', color: DASH.red },
    nothing: { label: 'Tapped nothing', color: DASH.faint },
    failed: { label: 'The purchase failed', color: DASH.violet },
  })[o];

function Wall({ rows, before, at, show }: { rows: FirstRunWallRow[]; before: FirstRunWallRow[]; at: string; show: (step: string) => void }) {
  const [all, setAll] = useState(false);
  const w = countWall(rows);
  const b = countWall(before);
  const was = (n: number) => (b.saw > 0 ? pct(n, b.saw) : '');
  const outcomes = OUTCOMES.filter((o) => w.outcomes[o] > 0);
  const lines: { key: string; name: string; note?: string; n: number; was: number; side?: boolean; lost?: number; last?: string; step: string; always?: boolean }[] = [
    { key: 'saw', name: 'Saw the paywall', n: w.saw, was: b.saw, step: 'paywall_shown', always: true },
    { key: 'x', name: 'Tapped the ✕ to leave', note: w.xEach !== null && w.xEach > 1 ? `usually ${Math.round(w.xEach)} times each` : undefined, n: w.x, was: b.x, side: true, step: 'paywall_shown', always: true },
    { key: 'offer', name: 'Saw the 50% offer', n: w.offer, was: b.offer, side: true, step: 'exit_offer_shown', always: true },
    { key: 'offerTap', name: 'Took the 50% offer', n: w.offerTapped, was: b.offerTapped, side: true, step: 'exit_offer_shown', always: true },
    { key: 'tap', name: 'Tapped the button', n: w.tapped, was: b.tapped, lost: w.saw - w.tapped, last: w.tapSecs !== null ? `after ${secs(w.tapSecs)}` : '', step: 'purchase_started', always: true },
    { key: 'month', name: 'Chose monthly', n: w.monthly, was: b.monthly, side: true, step: 'monthly', always: true },
    { key: 'close', name: 'Closed Apple’s sheet', n: w.closedSheet, was: b.closedSheet, side: true, last: w.sheetSecs !== null ? `open ${secs(w.sheetSecs)}` : '', step: 'purchase_cancelled', always: true },
    { key: 'restore', name: 'Tried Restore purchases', n: w.restore, was: b.restore, side: true, step: 'paywall_shown' },
    { key: 'prices', name: 'Prices did not load', n: w.noPrices, was: b.noPrices, side: true, step: 'paywall_shown' },
    { key: 'why', name: 'Said what holds them back', n: w.answered, was: b.answered, side: true, step: 'paywall_feedback' },
    { key: 'buy', name: 'Trial or purchase', note: w.bought > 0 ? `${w.trials} on a trial` : undefined, n: w.bought, was: b.bought, lost: w.tapped - w.bought, step: 'purchase_completed', always: true },
  ];
  const worst = w.saw - w.tapped > w.tapped - w.bought ? 'tap' : 'buy';
  const people = [...rows].sort((x, y) => y.startedAt.localeCompare(x.startedAt));

  return (
    <div className="mt-8">
      <h3 className="text-[15px] font-semibold" style={{ color: DASH.ink }}>On the paywall</h3>
      <p className="mt-0.5 text-xs" style={{ color: DASH.muted }}>
        Where the {fmt.format(w.saw)} {w.saw === 1 ? 'person' : 'people'} who saw it stopped.
        {w.saw < 30 && ' Still few people, so one person moves these numbers a lot.'}
      </p>
      <div className="mt-3 flex h-4 gap-0.5 overflow-hidden rounded-full" style={{ background: DASH.track }}>
        {outcomes.map((o) => (
          <div key={o} title={outcomeLook(o).label} style={{ flexGrow: w.outcomes[o], background: outcomeLook(o).color }} />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {outcomes.map((o) => (
          <li key={o} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: outcomeLook(o).color }} />
            <b className="tabular-nums">{w.outcomes[o]}</b>
            <span style={{ color: DASH.muted }}>{outcomeLook(o).label} · {pct(w.outcomes[o], w.saw)}</span>
          </li>
        ))}
      </ul>

      <div className="mt-5 overflow-x-auto">
        <table className="w-full text-sm sm:min-w-[560px]">
          <Head cells={['What they did', 'People', '', 'Share', ...(b.saw > 0 ? [`Before (${b.saw})`] : []), 'Lost here', 'Time']} />
          <tbody>
            {lines.filter((l) => l.always || l.n > 0).map((l) => (
              <Line
                key={l.key} name={l.name} note={l.note} n={l.n} of={w.saw} side={l.side} color={DASH.violet} lost={l.lost}
                worst={l.key === worst} last={l.last ?? ''} before={b.saw > 0 ? was(l.was) : undefined}
                active={!l.side && at === l.step} onClick={() => show(l.step)}
              />
            ))}
          </tbody>
        </table>
      </div>

      <h4 className="mt-6 text-sm font-semibold" style={{ color: DASH.ink }}>One by one, newest first</h4>
      <ul className="mt-2 space-y-2">
        {people.slice(0, all ? 60 : 8).map((r, i) => (
          <Person key={`${r.startedAt}-${i}`} r={r} />
        ))}
      </ul>
      {people.length > 8 && (
        <button className="mt-3 text-xs font-semibold" style={{ color: DASH.blue }} onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show ${Math.min(60, people.length)}`}
        </button>
      )}
    </div>
  );
}

function Person({ r }: { r: FirstRunWallRow }) {
  const o = outcomeOf(r);
  const taps = r.tapsYear + r.tapsMonth;
  const did: string[] = [];
  if (taps > 0) did.push(`tapped the button${taps > 1 ? ` ×${taps}` : ''}${r.secsToTap !== null ? ` after ${secs(r.secsToTap)}` : ''}`);
  if (r.tapsMonth > 0) did.push('monthly');
  if (r.sheetsClosed > 0) did.push(`closed Apple’s sheet${r.sheetsClosed > 1 ? ` ×${r.sheetsClosed}` : ''}${r.sheetSecs !== null ? ` (open ${secs(r.sheetSecs)})` : ''}`);
  if (r.xTaps > 0) did.push(`✕ ×${r.xTaps}`);
  if (r.offerTaps > 0) did.push('took the 50% offer');
  if (r.restoreTried) did.push('tried Restore');
  if (r.noPrices) did.push('prices did not load');
  if (r.wallViews > 1) did.push(`came back to the wall ×${r.wallViews - 1}`);
  if (r.reason && r.reason !== 'skipped') did.push(`“${r.note ?? REASON_LABEL[r.reason] ?? r.reason}”`);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-xs" style={{ background: DASH.inset, border: `1px solid ${DASH.line}` }}>
      <span className="w-24 shrink-0 tabular-nums" style={{ color: DASH.faint }}>
        {new Date(r.startedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
      </span>
      <span className="flex items-center gap-1.5 font-semibold" style={{ color: DASH.ink }}>
        <span className="h-2 w-2 rounded-full" style={{ background: outcomeLook(o).color }} />
        {o === 'bought' ? (r.boughtTrial ? 'Trial' : 'Bought') : o === 'failed' ? 'Failed' : 'Left'}
      </span>
      <span style={{ color: DASH.muted }}>{did.length ? did.join(' · ') : 'tapped nothing'}</span>
    </li>
  );
}

function Loss({ children }: { children: ReactNode }) {
  return <p className="mt-3 rounded-xl px-4 py-3 text-sm" style={{ background: DASH.redSoft, color: DASH.red }}>{children}</p>;
}

// ---------------------------------------------------------------- the card

export function FirstRun({ windows, wall }: { windows: FirstRunWindow[]; wall: FirstRunWallRow[] | null }) {
  const [days, setDays] = useState<7 | 14 | 30>(14);
  /** undefined: not picked yet, so the newest version. null: all of them. */
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [at, setAt] = useState<string>('hook');
  const [now] = useState(() => Date.now());
  const win = windows.find((w) => w.days === days) ?? windows[0];
  const versions = useMemo(() => {
    const starts = new Map<string, number>();
    for (const r of win.rows) if (r.appVersion && r.step === 'hook') starts.set(r.appVersion, r.installs);
    return [...starts.entries()].sort((a, b) => cmpVersion(b[0], a[0]));
  }, [win]);
  const version = picked === undefined ? (versions[0]?.[0] ?? null) : picked;
  const old = version !== null && cmpVersion(version, NEW_FIRST_RUN) < 0;
  const lines = stepLines(win.rows, version);
  const start = lines.find((l) => l.step === 'hook')?.installs ?? 0;
  /** Until the wall's own report exists, its bare counts stay in this table. */
  const shown = wall ? lines.filter((l) => !isWallStep(l.step) || l.step === 'paywall_shown') : lines;
  const worst = [...lines].sort((a, b) => b.lost - a.lost)[0];

  const inDays = (wall ?? []).filter((r) => now - new Date(r.startedAt).getTime() <= days * 864e5);
  const wallRows = version === null ? inDays : inDays.filter((r) => r.appVersion === version);
  const wallBefore = version === null ? [] : inDays.filter((r) => r.appVersion !== null && cmpVersion(r.appVersion, version) < 0);

  const toggle = (on: boolean) =>
    on ? { background: DASH.card, color: DASH.ink, boxShadow: `0 1px 2px ${DASH.shadow}` } : { color: DASH.muted };

  return (
    <div className={`grid items-start gap-6 ${old ? 'xl:grid-cols-[440px_minmax(0,1fr)]' : 'xl:grid-cols-[340px_minmax(0,1fr)]'}`}>
      <div className="xl:sticky xl:top-4">
        {old ? <OldPhone at={at} onStep={setAt} /> : <Phone at={at} onStep={setAt} />}
      </div>
      <div className="min-w-0">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded-lg p-0.5" style={{ background: DASH.track }}>
            {([7, 14, 30] as const).map((d) => (
              <button key={d} onClick={() => setDays(d)} className="rounded-md px-3 py-1 text-xs font-semibold" style={toggle(days === d)}>
                {d} days
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1 rounded-lg p-0.5" style={{ background: DASH.track }}>
            {versions.map(([v, n]) => (
              <button key={v} onClick={() => setPicked(v)} className="rounded-md px-3 py-1 text-xs font-semibold tabular-nums" style={toggle(version === v)}>
                {v} <span style={{ color: DASH.faint }}>· {n}</span>
              </button>
            ))}
            <button onClick={() => setPicked(null)} className="rounded-md px-3 py-1 text-xs font-semibold" style={toggle(version === null)}>
              All versions
            </button>
          </div>
        </div>

        {start === 0 ? (
          <p className="text-sm" style={{ color: DASH.muted }}>Nobody started onboarding in these days{version ? ` on ${version}` : ''}.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm sm:min-w-[560px]">
                <Head cells={['Step', 'Reached', '', 'Share', 'Lost here', 'Time']} />
                <tbody>
                  {shown.map((l) => (
                    <Line
                      key={l.step} name={NAMES[l.step] ?? l.step} note={l.partial ? 'not in every version' : undefined} n={l.installs} of={start}
                      side={SIDE.has(l.step) || l.partial} color={isWallStep(l.step) ? DASH.violet : DASH.green} lost={l.lost}
                      worst={worst.lost > 0 && worst.step === l.step} last={secs(l.medianSecs)} active={at === l.step} onClick={() => setAt(l.step)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            {worst.lost > 0 && (
              <Loss>
                Before the paywall, most people leave right before <b>{NAMES[worst.step] ?? worst.step}</b>: {worst.lost} of {start} ({pct(worst.lost, start)}).
              </Loss>
            )}
            {wall === null ? (
              <p className="mt-6 text-sm" style={{ color: DASH.muted }}>
                Paste <code>supabase/migrations/20261230000000_analytics_first_run_wall.sql</code> into the Supabase SQL editor to see what people do on the paywall.
              </p>
            ) : wallRows.length > 0 ? (
              <Wall rows={wallRows} before={wallBefore} at={at} show={setAt} />
            ) : (
              <p className="mt-6 text-sm" style={{ color: DASH.muted }}>Nobody has reached the paywall yet in these days.</p>
            )}
            <p className="mt-4 text-xs" style={{ color: DASH.faint }}>Tap a row to see that screen on the phone.</p>
          </>
        )}
      </div>
    </div>
  );
}
