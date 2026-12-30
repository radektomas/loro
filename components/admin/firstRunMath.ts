import type { FirstRunRow, FirstRunWallRow } from '@/lib/analytics';

/**
 * The arithmetic behind the "First run" card, apart from the drawing so
 * scripts/first-run-card.test.mts can check it under plain node.
 */

/** The build the new onboarding and the new one-page wall shipped in. */
export const NEW_FIRST_RUN = '2.1.0';

export function cmpVersion(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true });
}

/** The onboarding in the order the app shows it, then the wall's events.
    `show` came with 2.1.0, `topics` left with it. */
export const STEP_ORDER = [
  'hook', 'motivation', 'selfLevel', 'show', 'lessonIntro', 'tapWord', 'wordBack', 'topics',
  'frequency', 'fluencyGoal', 'planBuild', 'planReady', 'handoff', 'taste', 'paywall',
  'paywall_shown', 'purchase_started', 'purchase_cancelled', 'exit_offer_shown',
  'purchase_completed', 'paywall_feedback',
];
const rank = (step: string) => {
  const i = STEP_ORDER.indexOf(step);
  return i < 0 ? STEP_ORDER.length : i;
};

export type StepLine = {
  step: string;
  installs: number;
  medianSecs: number | null;
  /** Fewer people than a later screen had: not every version shows it, so
      it takes no part in the drop-off. */
  partial: boolean;
  lost: number;
};

/**
 * One line per screen. The report groups by the screen's NUMBER as well as
 * its name, and the numbers moved in 2.1.0, so the same screen arrives as two
 * rows when versions are read together. An install is in exactly one of them,
 * so adding up is exact; the time shown is the bigger group's.
 */
export function stepLines(rows: FirstRunRow[], version: string | null): StepLine[] {
  const by = new Map<string, { installs: number; medianSecs: number | null; biggest: number }>();
  for (const r of rows) {
    if (r.appVersion !== version) continue;
    const had = by.get(r.step);
    if (!had) by.set(r.step, { installs: r.installs, medianSecs: r.medianSecs, biggest: r.installs });
    else {
      had.installs += r.installs;
      if (r.installs > had.biggest) {
        had.biggest = r.installs;
        had.medianSecs = r.medianSecs;
      }
    }
  }
  const lines: StepLine[] = [...by.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]))
    .map(([step, v]) => ({ step, installs: v.installs, medianSecs: v.medianSecs, partial: false, lost: 0 }));
  const screens = lines.filter((l) => !isWallStep(l.step));
  screens.forEach((l, i) => {
    l.partial = screens.slice(i + 1).some((later) => later.installs > l.installs);
  });
  let before: number | null = null;
  for (const l of lines) {
    if (l.partial || (isWallStep(l.step) && l.step !== 'paywall_shown')) continue;
    if (before !== null) l.lost = Math.max(0, before - l.installs);
    before = l.installs;
  }
  return lines;
}

export const isWallStep = (step: string) => rank(step) >= rank('paywall_shown') && rank(step) < STEP_ORDER.length;

// ---------------------------------------------------------------- the wall

export type Outcome = 'bought' | 'failed' | 'sheet' | 'x' | 'nothing';

/** Where a person stopped. Exactly one per person, so they add up to
    everyone who saw the wall. */
export function outcomeOf(r: FirstRunWallRow): Outcome {
  if (r.bought) return 'bought';
  if (r.failed) return 'failed';
  if (r.tapsYear + r.tapsMonth + r.offerTaps > 0) return 'sheet';
  if (r.xTaps > 0 || r.offerSeen) return 'x';
  return 'nothing';
}

export function median(xs: (number | null)[]): number | null {
  const s = xs.filter((x): x is number => x !== null && x >= 0 && x <= 1800).sort((a, b) => a - b);
  if (s.length === 0) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export type WallCount = {
  saw: number;
  tapped: number;
  monthly: number;
  closedSheet: number;
  x: number;
  offer: number;
  offerTapped: number;
  restore: number;
  noPrices: number;
  bought: number;
  trials: number;
  answered: number;
  tapSecs: number | null;
  sheetSecs: number | null;
  /** Median number of ✕ taps among those who tapped it. */
  xEach: number | null;
  outcomes: Record<Outcome, number>;
};

export function countWall(rows: FirstRunWallRow[]): WallCount {
  const n = (f: (r: FirstRunWallRow) => boolean) => rows.filter(f).length;
  const outcomes: Record<Outcome, number> = { bought: 0, failed: 0, sheet: 0, x: 0, nothing: 0 };
  for (const r of rows) outcomes[outcomeOf(r)]++;
  return {
    saw: rows.length,
    tapped: n((r) => r.tapsYear + r.tapsMonth + r.offerTaps > 0),
    monthly: n((r) => r.tapsMonth > 0),
    closedSheet: n((r) => r.sheetsClosed > 0),
    x: n((r) => r.xTaps > 0),
    offer: n((r) => r.offerSeen),
    offerTapped: n((r) => r.offerTaps > 0),
    restore: n((r) => r.restoreTried),
    noPrices: n((r) => r.noPrices),
    bought: outcomes.bought,
    trials: n((r) => r.boughtTrial),
    answered: n((r) => r.reason !== null && r.reason !== 'skipped'),
    tapSecs: median(rows.map((r) => r.secsToTap)),
    sheetSecs: median(rows.map((r) => r.sheetSecs)),
    xEach: median(rows.filter((r) => r.xTaps > 0).map((r) => r.xTaps)),
    outcomes,
  };
}
