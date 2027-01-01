import { getSupabase } from '@loro/core/supabase';

/**
 * Read side of the mobile product-funnel log.
 *
 * EVERY READ IS AN RPC, AND THAT IS THE SECURITY MODEL, not a style choice.
 * loro_analytics_events has an INSERT policy and no SELECT policy at all, so
 * a `.from('loro_analytics_events').select()` here would return an empty array
 * — not an error — for admin and stranger alike. The aggregates come from the
 * SECURITY DEFINER functions in migrations 20260826000000 and 20260830000000,
 * each of which re-checks loro_is_admin() server-side. So the browser bundle
 * can hold every one of these calls safely: the anon key grants nothing
 * without a signed-in admin session behind it, and the raw event log is never
 * exposed to the client in any case.
 *
 * That is also why this dashboard does NOT need SUPABASE_SERVICE_ROLE_KEY,
 * which is deliberately absent from Vercel and already blocks account deletion
 * and grandfathering. Nothing here would work any better if it were present.
 *
 * Rows arrive snake_case and are mapped to camelCase at this boundary, per
 * lib/creators.ts.
 */

/** Discriminated so the page can tell "no users yet" from "the migration has
    not been applied" — the two look identical if errors are swallowed into
    empty arrays, and confusing them wastes a day. */
export type Loaded<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * One row of the roster. "User" on screen, install underneath: the paywall is
 * bought through anonymously and sign-in is optional forever, so the install
 * pseudonym is the only identity most of the population has. firstSeen is the
 * install's first event ever — for anonymous-first users that predates any
 * sign-up, which is what retention must be measured from.
 */
export type UserRow = {
  installId: string;
  signedIn: boolean;
  firstSeen: string;
  lastActive: string;
  videosTotal: number;
  videos7d: number;
  /** null while the verdict is still open — the day-N calendar day has not
      fully elapsed yet. Distinct from false, which is a measured churn. */
  d1: boolean | null;
  d3: boolean | null;
  d7: boolean | null;
  subStatus: 'subscribed' | 'restored' | 'none';
};

export type Retention = {
  d1Returned: number;
  d1Cohort: number;
  d3Returned: number;
  d3Cohort: number;
  d7Returned: number;
  d7Cohort: number;
  /** Median video_watched over installs active in the last 7 days, zeros
      included; null when nobody was active at all. */
  medianVideos7d: number | null;
  dauToday: number;
};

export type DauPoint = { day: string; dau: number };

/**
 * One day of the loop — what the app is FOR, counted. Every column is an
 * event 1.3.0 started writing (migration 20260907000000 reads them), so a
 * day before that build is a row of zeros rather than a missing row.
 */
export type LoopDay = {
  day: string;
  active: number;
  saved: number;
  answered: number;
  correct: number;
  reviews: number;
  reviewsLanded: number;
  reminderTaps: number;
  goalsMet: number;
  goalInstalls: number;
};

export type Dashboard = {
  retention: Retention;
  dau: DauPoint[];
  users: UserRow[];
  /**
   * Null when the loop report could not load — and then `loopError` says
   * why. Tolerated separately from the rest, deliberately: the loop's
   * function shipped later than the other three, and a dashboard that goes
   * fully dark until a migration is applied hides the numbers that were
   * fine a minute ago.
   */
  loop: LoopDay[] | null;
  loopError: string | null;
};

type Row = Record<string, unknown>;

const num = (value: unknown): number => {
  // Postgres bigint arrives as a string through PostgREST when it exceeds
  // JS's safe range, and as a number otherwise. Normalising here keeps every
  // chart's arithmetic honest instead of silently concatenating strings.
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : 0;
};
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
/** Postgres boolean-or-null survives the trip as-is; anything else is null. */
const triState = (value: unknown): boolean | null =>
  typeof value === 'boolean' ? value : null;

async function call(fn: string, args: Record<string, unknown>): Promise<Row[]> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured in this browser.');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    // The two failures worth naming, because they are the two that happen and
    // they have completely different fixes.
    if (error.message.includes('admin only')) {
      throw new Error('This Supabase account is not in loro_admins.');
    }
    if (/could not find the function|does not exist/i.test(error.message)) {
      const migration =
        fn === 'loro_analytics_loop'
          ? '20260907000000_analytics_loop.sql'
          : fn === 'loro_analytics_wall' || fn === 'loro_analytics_subscribers'
            ? '20260924000000_analytics_wall_subscribers.sql'
            : '20260830000000_analytics_retention.sql';
      throw new Error(`${fn} is missing — apply supabase/migrations/${migration}.`);
    }
    throw new Error(`${fn}: ${error.message}`);
  }
  return Array.isArray(data) ? (data as Row[]) : data ? [data as Row] : [];
}

/**
 * Is the caller an admin — and if we cannot tell, WHY NOT.
 *
 * lib/creators.ts's isAdmin() collapses every failure into `false`, which is
 * right for the screens it was written for (a non-admin and a network blip
 * both mean "do not show the review UI"). It is wrong here, because it makes
 * three very different situations render the same dead end: not signed in,
 * signed in as the wrong account, and the RPC itself failing. The first costs
 * a sign-in, the second costs a row in loro_admins, and the third is a broken
 * deployment — telling them apart is the difference between a five-second fix
 * and an afternoon.
 */
export async function checkAdmin(): Promise<Loaded<boolean>> {
  const supabase = getSupabase();
  if (!supabase) {
    return {
      ok: false,
      error:
        'Supabase is not configured in this browser — NEXT_PUBLIC_SUPABASE_URL / _ANON_KEY are missing from this environment.',
    };
  }
  const { data, error } = await supabase.rpc('loro_is_admin');
  if (error) return { ok: false, error: `loro_is_admin: ${error.message}` };
  return { ok: true, data: data === true };
}

/**
 * Everything the dashboard renders, in one round trip's worth of parallel
 * RPCs. One failure fails the whole load ON PURPOSE — a half-populated
 * dashboard where the roster loaded and the retention cards silently didn't
 * is worse than an error, because every number on it still looks
 * authoritative.
 */
export async function loadDashboard(
  allBuilds: boolean
): Promise<Loaded<Dashboard>> {
  const args = { p_all_builds: allBuilds };
  try {
    const [retention, dau, users] = await Promise.all([
      call('loro_analytics_retention', args),
      call('loro_analytics_dau', { p_days: 7, ...args }),
      call('loro_analytics_users', { p_limit: 500, ...args }),
    ]);

    // The loop, on its own footing — see Dashboard.loop.
    let loop: LoopDay[] | null = null;
    let loopError: string | null = null;
    try {
      const rows = await call('loro_analytics_loop', { p_days: 14, ...args });
      loop = rows.map((row) => ({
        day: str(row.day),
        active: num(row.active),
        saved: num(row.saved),
        answered: num(row.answered),
        correct: num(row.correct),
        reviews: num(row.reviews),
        reviewsLanded: num(row.reviews_landed),
        reminderTaps: num(row.reminder_taps),
        goalsMet: num(row.goals_met),
        goalInstalls: num(row.goal_installs),
      }));
    } catch (err) {
      loopError = err instanceof Error ? err.message : String(err);
    }

    const r = retention[0] ?? {};
    return {
      ok: true,
      data: {
        loop,
        loopError,
        retention: {
          d1Returned: num(r.d1_returned),
          d1Cohort: num(r.d1_cohort),
          d3Returned: num(r.d3_returned),
          d3Cohort: num(r.d3_cohort),
          d7Returned: num(r.d7_returned),
          d7Cohort: num(r.d7_cohort),
          // Genuinely null when nobody was active — distinct from a measured
          // median of zero videos.
          medianVideos7d:
            r.median_videos_7d == null ? null : num(r.median_videos_7d),
          dauToday: num(r.dau_today),
        },
        dau: dau.map((row) => ({ day: str(row.day), dau: num(row.dau) })),
        users: users.map((row) => ({
          installId: str(row.install_id),
          signedIn: row.signed_in === true,
          firstSeen: str(row.first_seen),
          lastActive: str(row.last_active),
          videosTotal: num(row.videos_total),
          videos7d: num(row.videos_7d),
          d1: triState(row.d1),
          d3: triState(row.d3),
          d7: triState(row.d7),
          subStatus:
            row.sub_status === 'subscribed' || row.sub_status === 'restored'
              ? row.sub_status
              : 'none',
        })),
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ------------------------------------------------- /analyticsforradek page

/**
 * THE OWNER'S DASHBOARD (2026-09-24) — the questions Radek asked on 23 Sep
 * ("did we grow?", "how does the wall convert?", "what did the trialists
 * do?", "is retention bad?"), each as one block. Two new functions back it
 * (migration 20260924000000_analytics_wall_subscribers.sql); the rest is
 * the same daily/retention/dau calls the admin page makes.
 */
export type WallWindow = {
  label: string;
  from: string;
  to: string;
  installs: number;
  sawWall: number;
  tapped: number;
  cancelled: number;
  failed: number;
  completed: number;
};

export type SubscriberRow = {
  installId: string;
  boughtAt: string;
  packageType: string;
  trial: string | null;
  appVersion: string;
  minsBefore: number;
  daysActiveAfter: number;
  lastSeenDays: number;
  videosAfter: number;
  savedAfter: number;
  reviewsAfter: number;
  answersAfter: number;
  /** Null for a build that does not send it, or before the 2027-01-01 SQL. */
  minutesAfter: number | null;
};

export type FeedbackRow = {
  answeredAt: string;
  reason: string;
  note: string | null;
  packageId: string | null;
  appVersion: string;
};

/** One "How's Loro so far?" answer (loro_analytics_app_feedback). */
export type AppFeedbackRow = {
  answeredAt: string;
  installId: string;
  source: string; // day0 | progress
  mood: string; // meh | ok | love | skipped
  note: string | null;
  videos: number | null;
  appVersion: string;
};

/** One install in the paywall A/B test (loro_analytics_paywall_ab). */
export type AbRow = {
  installId: string;
  variant: 'hard' | 'madrid' | string | null;
  /** The wall shape, from 1.9.3 (20261013000000): 'multi' | 'single', and
      'note' (the team-note arm) from the build after 1.9.9. */
  style: 'multi' | 'single' | string | null;
  assignedAt: string;
  installedAt: string | null;
  installVersion: string | null;
  onboarded: boolean;
  skippedOnboarding: boolean;
  blanks: number;
  blanksRight: number;
  wordsSaved: number;
  reachedMadrid: boolean;
  wallViews: number;
  firstWallAt: string | null;
  wallAfter: string | null;
  demoSeen: boolean;
  demoMs: number | null;
  reachedPrice: boolean;
  tappedBuy: number;
  cancelled: number;
  trial: boolean;
  restored: boolean;
  feedback: string | null;
  feedbackNote: string | null;
  tourDone: boolean;
  tourSkippedAt: string | null;
  activeDays: number;
  lastSeen: string;
};

export type DailyPoint = {
  day: string;
  newInstalls: number;
  paywallViews: number;
  purchases: number;
  videosWatched: number;
};

/** One step of the first run (loro_analytics_first_run, 20261110000000):
    an onboarding screen or a paywall event, for one app version, or for
    every version when appVersion is null. */
export type FirstRunRow = {
  appVersion: string | null;
  step: string;
  stepOrder: number;
  installs: number;
  /** Median seconds on an onboarding screen; null for the wall's events. */
  medianSecs: number | null;
};

/** The first-run report for one window of days. */
export type FirstRunWindow = { days: 7 | 14 | 30; rows: FirstRunRow[] };

/** One new person on the paywall (loro_analytics_first_run_wall,
    20261230000000): what they tapped and how it ended. No install id. */
export type FirstRunWallRow = {
  appVersion: string | null;
  startedAt: string;
  wallViews: number;
  /** Seconds from first seeing the wall to first tapping the button. */
  secsToTap: number | null;
  tapsYear: number;
  tapsMonth: number;
  sheetsClosed: number;
  /** How long Apple's sheet stayed open the first time it was closed. */
  sheetSecs: number | null;
  /** Taps on the ✕, not counting the offer that opens by itself. */
  xTaps: number;
  offerSeen: boolean;
  offerTaps: number;
  bought: string | null;
  boughtTrial: boolean;
  boughtOffer: boolean;
  failed: boolean;
  noPrices: boolean;
  restoreTried: boolean;
  reason: string | null;
  note: string | null;
};

export type RadekDashboard = {
  /** The last 30 days; null until 20261230000000_analytics_first_run_wall.sql
      is applied. */
  firstRunWall: FirstRunWallRow[] | null;
  /** null until 20261110000000_analytics_first_run.sql is applied. */
  firstRun: FirstRunWindow[] | null;
  daily: DailyPoint[];
  windows: WallWindow[];
  subscribers: SubscriberRow[] | null; // null until the migration is applied
  feedback: FeedbackRow[] | null; // null until 20261009000000 is applied
  appFeedback: AppFeedbackRow[] | null; // null until 20261118000000 is applied
  ab: AbRow[] | null; // null until 20261012000000 is applied
  retention: Retention;
  dau: DauPoint[];
  loadedAt: string;
};

async function wallWindow(label: string, from: Date, to: Date, allBuilds: boolean): Promise<WallWindow> {
  const rows = await call('loro_analytics_wall', {
    p_from: from.toISOString(),
    p_to: to.toISOString(),
    p_all_builds: allBuilds,
  });
  const r = rows[0] ?? {};
  return {
    label,
    from: from.toISOString(),
    to: to.toISOString(),
    installs: num(r.installs),
    sawWall: num(r.saw_wall),
    tapped: num(r.tapped),
    cancelled: num(r.cancelled),
    failed: num(r.failed),
    completed: num(r.completed),
  };
}

export async function loadRadekDashboard(allBuilds = false): Promise<Loaded<RadekDashboard>> {
  try {
    const now = new Date();
    const dayMs = 864e5;
    const d = (daysAgo: number) => new Date(now.getTime() - daysAgo * dayMs);
    const [daily, last14, prev14, last7, retentionRows, dauRows] = await Promise.all([
      call('loro_analytics_daily', { p_days: 60, p_all_builds: allBuilds }),
      wallWindow('Last 14 days', d(14), now, allBuilds),
      wallWindow('14 days before that', d(28), d(14), allBuilds),
      wallWindow('Last 7 days', d(7), now, allBuilds),
      call('loro_analytics_retention', { p_all_builds: allBuilds }),
      call('loro_analytics_dau', { p_days: 30, p_all_builds: allBuilds }),
    ]);
    let subscribers: SubscriberRow[] | null = null;
    try {
      const rows = await call('loro_analytics_subscribers', { p_all_builds: allBuilds });
      subscribers = rows.map((r) => ({
        installId: str(r.install_id),
        boughtAt: str(r.bought_at),
        packageType: str(r.package_type) || '?',
        trial: r.trial ? str(r.trial) : null,
        appVersion: str(r.app_version),
        minsBefore: num(r.mins_before),
        daysActiveAfter: num(r.days_active_after),
        lastSeenDays: num(r.last_seen_days),
        videosAfter: num(r.videos_after),
        savedAfter: num(r.saved_after),
        reviewsAfter: num(r.reviews_after),
        answersAfter: num(r.answers_after),
        minutesAfter: r.minutes_after == null ? null : num(r.minutes_after),
      }));
    } catch (err) {
      // The migration not applied yet: the rest of the page still renders.
      if (!(err instanceof Error && /missing|does not exist|could not find/i.test(err.message))) throw err;
    }
    let feedback: FeedbackRow[] | null = null;
    try {
      const rows = await call('loro_analytics_paywall_feedback', { p_all_builds: allBuilds });
      feedback = rows.map((r) => ({
        answeredAt: str(r.answered_at),
        reason: str(r.reason),
        note: r.note ? str(r.note) : null,
        packageId: r.package_id ? str(r.package_id) : null,
        appVersion: str(r.app_version),
      }));
    } catch (err) {
      if (!(err instanceof Error && /missing|does not exist|could not find/i.test(err.message))) throw err;
    }
    let appFeedback: AppFeedbackRow[] | null = null;
    try {
      const rows = await call('loro_analytics_app_feedback', { p_all_builds: allBuilds });
      appFeedback = rows.map((r) => ({
        answeredAt: str(r.answered_at),
        installId: str(r.install_id),
        source: str(r.source),
        mood: str(r.mood),
        note: r.note ? str(r.note) : null,
        videos: r.videos == null ? null : num(r.videos),
        appVersion: str(r.app_version),
      }));
    } catch (err) {
      if (!(err instanceof Error && /missing|does not exist|could not find/i.test(err.message))) throw err;
    }
    let ab: AbRow[] | null = null;
    try {
      const rows = await call('loro_analytics_paywall_ab', { p_all_builds: allBuilds });
      ab = rows.map((r) => ({
        installId: str(r.install_id),
        variant: r.variant ? str(r.variant) : null,
        style: r.style ? str(r.style) : null,
        assignedAt: str(r.assigned_at),
        installedAt: r.installed_at ? str(r.installed_at) : null,
        installVersion: r.install_version ? str(r.install_version) : null,
        onboarded: Boolean(r.onboarded),
        skippedOnboarding: Boolean(r.skipped_onboarding),
        blanks: num(r.blanks),
        blanksRight: num(r.blanks_right),
        wordsSaved: num(r.words_saved),
        reachedMadrid: Boolean(r.reached_madrid),
        wallViews: num(r.wall_views),
        firstWallAt: r.first_wall_at ? str(r.first_wall_at) : null,
        wallAfter: r.wall_after ? str(r.wall_after) : null,
        demoSeen: Boolean(r.demo_seen),
        demoMs: r.demo_ms == null ? null : num(r.demo_ms),
        reachedPrice: Boolean(r.reached_price),
        tappedBuy: num(r.tapped_buy),
        cancelled: num(r.cancelled),
        trial: Boolean(r.trial),
        restored: Boolean(r.restored),
        feedback: r.feedback ? str(r.feedback) : null,
        feedbackNote: r.feedback_note ? str(r.feedback_note) : null,
        tourDone: Boolean(r.tour_done),
        tourSkippedAt: r.tour_skipped_at ? str(r.tour_skipped_at) : null,
        activeDays: num(r.active_days),
        lastSeen: str(r.last_seen),
      }));
    } catch (err) {
      if (!(err instanceof Error && /missing|does not exist|could not find/i.test(err.message))) throw err;
    }
    let firstRun: FirstRunWindow[] | null = null;
    try {
      firstRun = await Promise.all(
        ([7, 14, 30] as const).map(async (days) => {
          const rows = await call('loro_analytics_first_run', {
            p_from: d(days).toISOString(),
            p_to: now.toISOString(),
            p_all_builds: allBuilds,
          });
          return {
            days,
            rows: rows.map((r) => ({
              appVersion: r.app_version ? str(r.app_version) : null,
              step: str(r.step),
              stepOrder: num(r.step_order),
              installs: num(r.installs),
              medianSecs: r.median_secs == null ? null : num(r.median_secs),
            })),
          };
        })
      );
    } catch (err) {
      if (!(err instanceof Error && /missing|does not exist|could not find/i.test(err.message))) throw err;
    }
    let firstRunWall: FirstRunWallRow[] | null = null;
    try {
      const rows = await call('loro_analytics_first_run_wall', {
        p_from: d(30).toISOString(),
        p_to: now.toISOString(),
        p_all_builds: allBuilds,
      });
      const maybe = (v: unknown) => (v == null ? null : num(v));
      firstRunWall = rows.map((r) => ({
        appVersion: r.app_version ? str(r.app_version) : null,
        startedAt: str(r.started_at),
        wallViews: num(r.wall_views),
        secsToTap: maybe(r.secs_to_tap),
        tapsYear: num(r.taps_year),
        tapsMonth: num(r.taps_month),
        sheetsClosed: num(r.sheets_closed),
        sheetSecs: maybe(r.sheet_secs),
        xTaps: num(r.x_taps),
        offerSeen: Boolean(r.offer_seen),
        offerTaps: num(r.offer_taps),
        bought: r.bought ? str(r.bought) : null,
        boughtTrial: Boolean(r.bought_trial),
        boughtOffer: Boolean(r.bought_offer),
        failed: Boolean(r.failed),
        noPrices: Boolean(r.no_prices),
        restoreTried: Boolean(r.restore_tried),
        reason: r.reason ? str(r.reason) : null,
        note: r.note ? str(r.note) : null,
      }));
    } catch (err) {
      if (!(err instanceof Error && /missing|does not exist|could not find/i.test(err.message))) throw err;
    }
    const rt = retentionRows[0] ?? {};
    return {
      ok: true,
      data: {
        firstRun,
        firstRunWall,
        daily: daily.map((r) => ({
          day: str(r.day),
          newInstalls: num(r.new_installs),
          paywallViews: num(r.paywall_views),
          purchases: num(r.purchases),
          videosWatched: num(r.videos_watched),
        })),
        windows: [last7, last14, prev14],
        subscribers,
        feedback,
        appFeedback,
        ab,
        retention: {
          d1Returned: num(rt.d1_returned),
          d1Cohort: num(rt.d1_cohort),
          d3Returned: num(rt.d3_returned),
          d3Cohort: num(rt.d3_cohort),
          d7Returned: num(rt.d7_returned),
          d7Cohort: num(rt.d7_cohort),
          medianVideos7d: rt.median_videos_7d == null ? null : num(rt.median_videos_7d),
          dauToday: num(rt.dau_today),
        },
        dau: dauRows.map((r) => ({ day: str(r.day), dau: num(r.dau) })),
        loadedAt: now.toISOString(),
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
