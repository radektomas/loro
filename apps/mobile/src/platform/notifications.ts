import { AppState, Linking } from 'react-native';
import { cleanWord } from '@loro/core/dictionary';
import type { SavedWord } from '@loro/core/types';
import type * as NotificationsApi from 'expo-notifications';
import { storage } from '@loro/core/storage';
import { computeStreaks, dayKey } from '@loro/core/progress';
import { nextUp, tripPosition, tripStop, withLevelKnown } from '@loro/core/roadmap';
import { distinctWords, isLearned, readyWords } from '@loro/core/progress';
import { localFor } from '../vocab/countries';
import {
  atRiskCopy,
  dailyCopy,
  localLine,
  loroLine,
  recallLine,
  streakLine,
  trainLine,
  tripLine,
  type CopyContext,
  type NotifCopy,
  type NotifRoute,
} from './notificationCopy';
import { learnedTotal } from '../feed/wordLearned';
import { getTourWord } from './tourWord';
import { track } from './analytics';
import { storageDriver } from './storage';

/**
 * THE ONLY MODULE THAT TOUCHES expo-notifications. Nothing else imports it.
 *
 * That is the whole design rule, and it exists because notification bugs are
 * invisible: a stray schedule call somewhere else does not throw, it just
 * quietly adds a duplicate that fires next to the real one. Everything below
 * routes through ONE reconcile(), which cancels everything and rebuilds the
 * schedule from current state, so duplicates cannot accumulate no matter how
 * many times anything calls it.
 *
 * ⚠️ NATIVE MODULE, AND THIS FILE IS LOAD-BEARING FOR SOMETHING THAT IS NOT
 * NOTIFICATIONS. RecallHost imports it to mark a completed day, so anything
 * that throws here takes GRADING down with it: the user answers a blank
 * correctly and the app breaks. That is a far worse outcome than a missing
 * reminder, and it is why every native call below is behind the seam guard
 * rather than called directly. A binary without the native module logs one
 * warning and runs with no notifications. Rebuild to actually get them.
 *
 * WHAT IS SCHEDULED, and it is exactly two things:
 *
 *   daily reminder   a repeating DAILY trigger at the user's chosen time,
 *                    default 19:00. Streak-aware copy when the streak is worth
 *                    mentioning, generic otherwise.
 *   at-risk nudge    a ONE-SHOT DATE trigger at 20:30, armed only for a day
 *                    that has not been completed yet.
 *
 * WHY THE AT-RISK ONE IS NOT A REPEATING TRIGGER, since that is the obvious
 * shape and it is wrong. A local notification's content and its firing
 * condition are both fixed when it is scheduled; iOS cannot ask "has today been
 * completed?" at fire time. A repeating 20:30 trigger would therefore fire on
 * days the user had already practised, which is the exact nag this app should
 * never send. So it is armed one day at a time and re-armed by reconcile(),
 * which runs on foreground, on boot, and when learning data changes.
 *
 * THE SAME CONSTRAINT APPLIES TO COPY. The streak count in the daily reminder
 * is baked in at schedule time, so it goes stale unless something reschedules.
 * That something is reconcile() on the words-changed subscription.
 */

// ------------------------------------------------------------------ the seam

/** The module's value shape, for the lazily resolved instance below. */
type Seam = typeof import('expo-notifications');

/**
 * LAZY require RATHER THAN A STATIC import, and the difference is the whole
 * point of this block.
 *
 * A static `import * as Notifications from 'expo-notifications'` is hoisted, so
 * if the package throws while its own module body evaluates — which is what a
 * missing native module can do — the failure happens during THIS file's
 * evaluation, before any code here runs. Nothing in this module could catch it,
 * and it would propagate to every importer, RecallHost included. A literal
 * require inside a try is the same dependency edge as far as Metro's graph is
 * concerned, and it is catchable.
 *
 * Declared locally because this project has no @types/node, so `require` is
 * otherwise unknown to TypeScript (see the note in assets.d.ts).
 */
declare const require: (id: string) => unknown;

let seam: Seam | null = null;
let seamResolved = false;
let warned = false;

/**
 * ONE WARNING PER LAUNCH, and nothing user-facing.
 *
 * A person on a build without the native module cannot act on this, so a banner
 * or an error state would be noise at them about a decision they did not make.
 * The log line is for whoever is holding the device wondering why the reminder
 * never came.
 */
function warnUnavailable(reason: string): void {
  if (warned) return;
  warned = true;
  console.warn(
    `[loro:notif] notification seam unavailable, reminders are off for this ` +
      `launch (rebuild required?): ${reason}`
  );
}

function getSeam(): Seam | null {
  if (seamResolved) return seam;
  seamResolved = true;
  try {
    seam = require('expo-notifications') as Seam;
  } catch (error) {
    seam = null;
    warnUnavailable(String(error));
  }
  return seam;
}

/** Is there a working notifications module in this binary? Used by the settings
    section, which must not offer controls that cannot do anything. */
export function isNotificationSeamAvailable(): boolean {
  return getSeam() !== null;
}

/**
 * Every native call goes through here. Returns the fallback and warns once if
 * the seam is missing or the call throws, so no caller has to write its own
 * try/catch and no caller can forget to.
 */
async function withSeam<T>(label: string, run: (api: Seam) => Promise<T>, fallback: T): Promise<T> {
  const api = getSeam();
  if (!api) return fallback;
  try {
    return await run(api);
  } catch (error) {
    warnUnavailable(`${label} failed: ${String(error)}`);
    return fallback;
  }
}

// --------------------------------------------------------------- the handler

/**
 * Foreground presentation. Both banner and list are ON deliberately: with them
 * off, a notification that arrives while the app is open does nothing visible,
 * which makes the feature impossible to demonstrate and nearly impossible to
 * debug. shouldShowAlert is the deprecated spelling of the pair and is omitted.
 *
 * Module scope on purpose. This is a global registration and must be in place
 * before any notification can be delivered, which can be earlier than any
 * effect runs. Guarded like everything else: it subscribes to a native event
 * emitter, so it is a real throw site rather than a plain assignment.
 */
(() => {
  const api = getSeam();
  if (!api) return;
  try {
    api.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
  } catch (error) {
    warnUnavailable(`setNotificationHandler failed: ${String(error)}`);
  }
})();

// ------------------------------------------------------------------ the keys

/**
 * MOBILE-ONLY MMKV KEYS, under the 'loro.' namespace so the account-deletion
 * and switch-user sweeps take them (storageDriver.clearByPrefix callers). They
 * are a user preference and should die with the user's other data.
 *
 * The '.mobile.' segment says at a glance that core does not know about them,
 * the same convention onboarding's MOBILE_KEYS already uses (flow.ts).
 */
const KEYS = {
  /** When the free trial ends (ms since epoch), written at purchase — see
      noteTrialStarted. The trial reminder is scheduled from it. */
  trialEndsAt: 'loro.mobile.trialEndsAt',
  enabled: 'loro.mobile.notif.enabled',
  hour: 'loro.mobile.notif.hour',
  minute: 'loro.mobile.notif.minute',
  /** When the user last said "Not now" to the in-app explainer. */
  snoozedAt: 'loro.mobile.notif.snoozedAt',
} as const;

/** The default reminder time. 19:00 is after work and before the evening is
    gone, and it is far enough from the 20:30 nudge to read as two separate
    thoughts rather than a double tap. */
const DEFAULT_HOUR = 19;
const DEFAULT_MINUTE = 0;

/** The at-risk nudge's time. Late enough to mean "still time today", early
    enough not to be the last thing before sleep. */
const AT_RISK_HOUR = 20;
const AT_RISK_MINUTE = 30;

/** How long "Not now" holds. The ask is cheap to repeat and expensive to get
    wrong, so a week is the floor rather than a target. */
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Trailing debounce on the words-changed path.
 *
 * Grading fires per WORD, and a review session grades several in a row. Without
 * this, each one would cancel and rebuild the whole schedule, which is a pile
 * of native calls for a result that only the last one determines.
 */
const WORDS_DEBOUNCE_MS = 3000;

/** Identifies our own notifications when one is tapped. */
/** Where a tapped notification lands: the feed's review, or the Words tab (the trip). */
export type { NotifRoute } from './notificationCopy';

// ------------------------------------------------------------- preferences

export type NotificationPrefs = {
  enabled: boolean;
  hour: number;
  minute: number;
};

function readInt(key: string, fallback: number): number {
  const raw = storageDriver.local.getItem(key);
  if (raw === null) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function getPrefs(): NotificationPrefs {
  return {
    // Defaults to ON. The OS permission is the real gate, so an unset
    // preference means "as soon as they allow it, send them the reminder",
    // which is what someone who just tapped Allow expects.
    enabled: storageDriver.local.getItem(KEYS.enabled) !== '0',
    hour: readInt(KEYS.hour, DEFAULT_HOUR),
    minute: readInt(KEYS.minute, DEFAULT_MINUTE),
  };
}

export function setEnabled(enabled: boolean): void {
  storageDriver.local.setItem(KEYS.enabled, enabled ? '1' : '0');
  void reconcile();
}

export function setReminderTime(hour: number, minute: number): void {
  storageDriver.local.setItem(KEYS.hour, String(hour));
  storageDriver.local.setItem(KEYS.minute, String(minute));
  void reconcile();
}

/** "19:00", for display and for accessibility labels. */
export function formatTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// -------------------------------------------------------------- permission

export type PermissionState = 'granted' | 'denied' | 'undetermined';

/**
 * FALLS BACK TO 'denied', NOT 'undetermined'. With no seam there is nothing to
 * ask, and 'undetermined' would let the explainer raise itself over the feed
 * offering a permission the build cannot request.
 */
export async function getPermissionState(): Promise<PermissionState> {
  return withSeam<PermissionState>(
    'getPermissionsAsync',
    async (api) => {
      const permissions = await api.getPermissionsAsync();
      if (permissions.granted) return 'granted';
      // 'undetermined' is the only state iOS will still show a system prompt
      // for. Anything else, including a provisional grant that was later
      // revoked, has to go through Settings.
      return permissions.status === 'undetermined' ? 'undetermined' : 'denied';
    },
    'denied'
  );
}

/**
 * The system prompt. ONLY ever called from an explainer's Allow button (the
 * feed's NotificationPrompt, the post-purchase ReminderAsk) or the Progress
 * toggle, never cold.
 *
 * iOS gives exactly one chance at this per install: once denied, every later
 * requestPermissionsAsync resolves denied without showing anything. That is the
 * entire reason the in-app explainer exists and the entire reason this is not
 * called on launch.
 */
export async function requestPermission(
  /** Which ask led here, for the log: the feed explainer, the post-purchase
      card (ReminderAsk.tsx), or the Progress settings toggle. */
  from: 'feed' | 'purchase' | 'settings' = 'feed'
): Promise<PermissionState> {
  await withSeam('requestPermissionsAsync', (api) => api.requestPermissionsAsync(), null);
  const state = await getPermissionState();
  // The one iOS answer per install, recorded where it is given. Fire and
  // forget: analytics never throws, so grading (which reaches this module
  // through noteCorrectRecall) cannot be hurt by it.
  track('reminder_permission', { state, from });
  await reconcile();
  return state;
}

/** "Not now". Holds the ask for SNOOZE_MS; the system prompt is never shown. */
export function snoozePermissionAsk(): void {
  storageDriver.local.setItem(KEYS.snoozedAt, String(Date.now()));
}

/** Opens iOS Settings for this app, the only route back from a denial. */
export function openSystemSettings(): void {
  void Linking.openSettings();
}

// -------------------------------------------------- the in-app explainer ask

const promptListeners = new Set<() => void>();

/**
 * Raised once per process at most. The sheet is a moment, not a queue: if the
 * user is looking at it and grades another word, a second raise would be a
 * flicker rather than a second chance.
 */
let promptedThisSession = false;

export function subscribeToPermissionPrompt(listener: () => void): () => void {
  promptListeners.add(listener);
  return () => promptListeners.delete(listener);
}

/**
 * Should we show the in-app explainer right now?
 *
 * The FIRST successful recall is the earliest this can return true, because the
 * only caller runs on a successful recall. That ordering is deliberate: asking
 * cold on launch, before the user has felt the thing the notification is for,
 * spends the one iOS prompt on someone with no reason to say yes.
 */
async function shouldAskForPermission(): Promise<boolean> {
  if (promptedThisSession) return false;
  if (!getPrefs().enabled) return false;
  const snoozedAt = readInt(KEYS.snoozedAt, 0);
  if (snoozedAt > 0 && Date.now() - snoozedAt < SNOOZE_MS) return false;
  return (await getPermissionState()) === 'undetermined';
}

/**
 * Called by the feed once the celebration has finished playing. Raises the
 * explainer if this is a moment worth asking in, and does nothing otherwise.
 *
 * THE CALLER OWNS THE TIMING, not this module. "After the celebration" is a
 * fact about the feed's animation, so RecallHost holds that delay; importing
 * CELEBRATE_MS into a platform seam would point the dependency the wrong way.
 */
export async function maybeAskForPermission(): Promise<void> {
  if (!(await shouldAskForPermission())) return;
  promptedThisSession = true;
  track('reminder_ask_shown', { from: 'feed' });
  for (const listener of promptListeners) listener();
}

/**
 * THE POST-PURCHASE ASK HAS SPOKEN FOR THIS SESSION (ReminderAsk.tsx). A
 * "Not now" there must not be followed by the feed's explainer two answers
 * later; the feed's ask stays as the second chance on a LATER launch, which
 * is why the post-purchase "Not now" records no snooze.
 */
export function notePermissionAskedThisSession(): void {
  promptedThisSession = true;
}

/** Can the post-purchase card offer anything? Same gates as the feed's ask,
    minus the snooze: buying is a fresh moment, not a repeat of one. */
export async function canAskForPermission(): Promise<boolean> {
  if (!isNotificationSeamAvailable() || !getPrefs().enabled) return false;
  return (await getPermissionState()) === 'undetermined';
}

// ------------------------------------------------------------------- state

/**
 * HAS THE USER PRACTISED TODAY?
 *
 * ⚠️ DO NOT REACH FOR computeStreaks().current HERE. It is the obvious check
 * and it is wrong: `current` deliberately counts back from today OR YESTERDAY
 * so a streak is not reported broken before the day is over (progress.ts). So
 * on a day with no practice at all it still reads >= 1 right up to midnight,
 * and the at-risk nudge would be cancelled for exactly the users it exists for.
 *
 * Day-key membership is the only honest test. getCorrectRecallDays is also the
 * same list computeStreaks is built from, so the two can never disagree.
 */
function completedToday(): boolean {
  return storage.getCorrectRecallDays().includes(dayKey(Date.now()));
}

// -------------------------------------------------------------------- copy


/**
 * THE REMINDER FOR ONE DAY, WRITTEN AHEAD OF TIME.
 *
 * A local notification's body is fixed when it is scheduled; nothing runs at
 * fire time. Until 2026-09-07 the reminder was one DAILY repeating trigger,
 * so a user who missed a day got the previous day's body ("5 days in a row
 * so far") the day after — stale, and silent about the freeze that had
 * just saved them. So the schedule is now one dated notification per day
 * for the next REMINDER_HORIZON_DAYS, each written for THAT day under the
 * one assumption that can be made in advance: nothing happens in between.
 * The moment something does happen, reconcile rewrites the lot.
 *
 * "Nothing happens" is exactly what computeStreaks(days, fireAt) computes:
 * the same recall-day list, read as of that morning. The day after a miss
 * it reports the freeze; two days after, the reset.
 */
function buildReminderContent(
  fireAt: number,
  /** The streak as it stands now — for the reset line, which names it. */
  streakNow: number
): NotificationsApi.NotificationContentInput {
  const then = computeStreaks(storage.getCorrectRecallDays(), fireAt);
  const yesterday = dayKey(calendarDayBefore(fireAt));
  const ctx = copyContext(fireAt, {
    streak: then.current,
    frozen: then.frozen.includes(yesterday),
    endedRun: then.current === 0 ? streakNow : 0,
  });
  const copy = dailyCopy(ctx, dayNumber(fireAt));
  return { title: copy.title, body: copy.body, data: { route: copy.route } };
}

/** Today's reminder, as it would read right now — the test send uses it. */
function buildDailyContent(now: number): NotificationsApi.NotificationContentInput {
  return buildReminderContent(now, computeStreaks(storage.getCorrectRecallDays(), now).current);
}

/** Local-calendar "the day before", DST-safe (day-of-month maths, not ms). */
function calendarDayBefore(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12).getTime();
}

/** Days of reminders written ahead. Two weeks: a user gone longer than that
    is not coming back for a lock-screen line, and iOS caps pending
    notifications at 64 anyway. */
const REMINDER_HORIZON_DAYS = 14;

/** The reminder time on the day `offset` days from now, local calendar. */
function reminderAt(now: number, offset: number, hour: number, minute: number): Date {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset, hour, minute, 0, 0);
}

function buildAtRiskContent(now: number): NotificationsApi.NotificationContentInput {
  const streak = computeStreaks(storage.getCorrectRecallDays(), now).current;
  const copy = atRiskCopy(copyContext(now, { streak, frozen: false, endedRun: 0 }), dayNumber(now));
  return { title: copy.title, body: copy.body, data: { route: copy.route } };
}

/**
 * The day's number, day-of-year. It picks the day's line. Not random:
 * reconcile() runs many times a day and a random pick would rewrite the
 * pending notification's text on every run. Deterministic per day means the
 * copy is stable all day and still different tomorrow.
 */
function dayNumber(ms: number): number {
  const date = new Date(ms);
  return Math.floor((date.getTime() - new Date(date.getFullYear(), 0, 1).getTime()) / 86_400_000);
}

/**
 * THE USER'S OWN MATERIAL for notificationCopy, as of `at`: a learned word to
 * ask back (a different one each day), the word they are on if it is not
 * trained yet, and where the trip is, with the city's local word.
 */
/**
 * THE WORDS BACK BY `at`, one row per word. The day-done pill and the
 * reminder both read this, so the pill's promise and the morning's line are
 * the same number. Two kinds, both of which the feed really does ask as
 * green blanks:
 *
 *   answered before and due by `at`  (core readyWords: the schedule)
 *   saved in the last RECENT_SAVE_DAYS and never asked yet  ('new' words are
 *     due a minute after saving; readyWords leaves them out only so a heavy
 *     saver's "N ready" is not 300, so RECENT keeps that cap here too)
 *
 * NOT a blue word typed right: storage.saveLevelWord files it as known and
 * it never returns (checked 2026-11-18, after first counting it by mistake).
 * Run through readyWords either way, so roadmap-locked words stay out.
 */
const RECENT_SAVE_DAYS = 2;

export function wordsBackAt(at: number): SavedWord[] {
  const seen = new Set<string>();
  const out: SavedWord[] = [];
  const recent = at - RECENT_SAVE_DAYS * 86_400_000;
  const words = storage
    .getSavedWords()
    .map((w) => (w.state === 'new' && w.savedAt >= recent ? { ...w, state: 'learning' as const } : w));
  for (const w of readyWords(words, at)) {
    const key = cleanWord(w.text).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(w);
  }
  return out;
}

/** How many come back by tomorrow's reminder time (the pill's number). */
export function wordsBackTomorrow(now: number = Date.now()): number {
  const { hour, minute } = getPrefs();
  return wordsBackAt(reminderAt(now, 1, hour, minute).getTime()).length;
}

/** "First days" for the copy: within EARLY_DAYS of the first word saved or filled. */
const EARLY_DAYS = 3;

function copyContext(
  at: number,
  streaks: Pick<CopyContext, 'streak' | 'frozen' | 'endedRun'>
): CopyContext {
  const words = storage.getSavedWords();
  const back = wordsBackAt(at);
  // The tour's reminder card promised THIS word for tomorrow (feed/ReminderAsk).
  const tourWord = getTourWord();
  const promised = tourWord
    ? back.find((w) => w.text === tourWord && at - w.savedAt < 2 * 86_400_000)
    : undefined;
  const named = promised ?? (back.length > 0 ? back[dayNumber(at) % back.length] : null);
  const firstAt = words.reduce((min, w) => Math.min(min, w.savedAt), Infinity);
  const learned = distinctWords(words)
    .filter(isLearned)
    .sort((a, b) => a.text.localeCompare(b.text));
  const recallWord = learned.length > 0 ? learned[dayNumber(at) % learned.length] : null;
  const next = nextUp(words);
  const pos = tripPosition(withLevelKnown(words, storage.getLevelKnownWords()).words);
  const here = tripStop(pos.stage);
  const after = tripStop(pos.stage + 1);
  const local = localFor(here.city);
  const localWord = local ? local.word : null;
  return {
    ...streaks,
    recall: recallWord ? { text: cleanWord(recallWord.text), meaning: recallWord.translation } : null,
    toTrain: next && next.word.state === 'new' ? cleanWord(next.word.text) : null,
    trip: {
      city: here.label,
      stage: pos.stage,
      learnedHere: pos.learnedHere,
      toNext: Math.max(1, pos.size - pos.learnedHere),
      nextCity: after.city,
      nextCountry: after.country,
      newCountryNext: after.country !== here.country,
      local: localWord,
    },
    learned: learned.length,
    back: {
      count: back.length,
      word: named ? { text: cleanWord(named.text), meaning: named.translation } : null,
    },
    early: Number.isFinite(firstAt) && at - firstAt < (EARLY_DAYS + 1) * 86_400_000,
  };
}

// ------------------------------------------------------------ the trial

/**
 * The paywall's timeline says "Day 5 · we remind you before anything is
 * charged", and this is what makes that line true. Written at the moment
 * Apple confirms the purchase (PaywallScreen), read by reconcile, which
 * schedules one dated notification TRIAL_REMINDER_DAYS_BEFORE days before
 * the trial ends, at a civil hour. Cleared like every other key when the
 * user is switched or deleted. A trial the user cancelled in Settings still
 * gets the reminder; "your trial ends" is true either way, and it says
 * where to cancel rather than that money is coming.
 */
const TRIAL_REMINDER_DAYS_BEFORE = 2;
const TRIAL_REMINDER_HOUR = 10;

export function noteTrialStarted(trialDays: number, now: number = Date.now()): void {
  if (!Number.isFinite(trialDays) || trialDays <= TRIAL_REMINDER_DAYS_BEFORE) return;
  const endsAt = new Date(now);
  endsAt.setDate(endsAt.getDate() + trialDays);
  storageDriver.local.setItem(KEYS.trialEndsAt, String(endsAt.getTime()));
  void reconcile();
}

/** Is a trial reminder still ahead? The post-purchase card mentions it only
    then (a paid-upfront annual has no trial to remind about). */
export function trialReminderPending(now: number = Date.now()): boolean {
  return trialReminderAt(now) !== null;
}

function trialReminderAt(now: number): Date | null {
  const raw = storageDriver.local.getItem(KEYS.trialEndsAt);
  const endsAt = raw ? Number(raw) : NaN;
  if (!Number.isFinite(endsAt) || endsAt <= now) return null;
  const d = new Date(endsAt);
  const at = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() - TRIAL_REMINDER_DAYS_BEFORE,
    TRIAL_REMINDER_HOUR,
    0,
    0,
    0
  );
  return at.getTime() > now ? at : null;
}

/**
 * WHAT THE TRIAL BUILT (Radek, 2026-10-01: the reminder should make the
 * charge "feel earned rather than a surprise"). The title says the trial is
 * ending, which is the promise the paywall makes; the body is what the
 * trial built: the words learned, where the trip has got to, how close the
 * next city is. No cancel instructions or "nothing changes" line (Radek,
 * 2026-10-02: "i dont want this part"). Baked in at schedule time like every
 * other notification's copy; reconcile() runs on foreground, boot and
 * words-changed, so the numbers are the user's last session.
 */
export function trialReminderBody(
  learned: number,
  city: string,
  stage: number,
  toNext: number,
  nextCity: string
): string {
  const next = `${nextCity} is ${toNext} ${toNext === 1 ? 'word' : 'words'} away.`;
  if (learned <= 0) return `Your trip starts in ${city}. Get a few saved words right in your videos and you're on your way to ${nextCity}.`;
  const words = `${learned} ${learned === 1 ? 'word' : 'words'}`;
  const where = stage > 0 ? `You've learned ${words} and made it to ${city}.` : `You've learned ${words} in ${city}.`;
  return `${where} ${next}`;
}

function buildTrialReminderContent(): NotificationsApi.NotificationContentInput {
  const words = storage.getSavedWords();
  const pos = tripPosition(withLevelKnown(words, storage.getLevelKnownWords()).words);
  return {
    title: `Your Loro trial ends in ${TRIAL_REMINDER_DAYS_BEFORE} days`,
    body: trialReminderBody(
      learnedTotal(words),
      tripStop(pos.stage).label,
      pos.stage,
      Math.max(1, pos.size - pos.learnedHere),
      tripStop(pos.stage + 1).city
    ),
    data: { route: 'review' satisfies NotifRoute },
  };
}

// -------------------------------------------------------------- scheduling

/**
 * The next 20:30 that belongs to a day the user has not completed.
 *
 * Today's if today is still open and 20:30 has not passed; tomorrow's
 * otherwise, since tomorrow cannot be completed yet. Re-evaluated on every
 * reconcile, which is what keeps a one-shot behaving like a daily nudge without
 * ever firing on a day that was already earned.
 */
function nextAtRiskAt(now: number, isCompleted: boolean): Date {
  const date = new Date(now);
  const todayAt = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    AT_RISK_HOUR,
    AT_RISK_MINUTE,
    0,
    0
  );
  if (!isCompleted && todayAt.getTime() > now) return todayAt;
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + 1,
    AT_RISK_HOUR,
    AT_RISK_MINUTE,
    0,
    0
  );
}

/**
 * Serialised, not merely awaited.
 *
 * reconcile() cancels everything and then reschedules, so two overlapping runs
 * can interleave into "cancel, cancel, schedule, schedule" and leave a
 * duplicate. Chaining every call onto the last one makes that impossible. The
 * catch keeps one failed run from poisoning every run after it.
 */
let chain: Promise<void> = Promise.resolve();

export function reconcile(): Promise<void> {
  chain = chain.catch(() => {}).then(runReconcile);
  return chain;
}

async function runReconcile(): Promise<void> {
  // withSeam swallows a missing module and a thrown call alike, so a scheduling
  // failure can never reach the caller. noteCorrectRecall runs inside grading,
  // and grading must survive anything this module does.
  await withSeam(
    'reconcile',
    async (api) => {
      // CANCEL EVERYTHING FIRST, ALWAYS, including when we are about to
      // schedule nothing. Turning the toggle off or losing permission has to
      // actually clear what is already queued in the OS.
      await api.cancelAllScheduledNotificationsAsync();

      if ((await getPermissionState()) !== 'granted') return;
      const now = Date.now();

      // THE TRIAL REMINDER, ahead of the preference check: the paywall's
      // timeline promises "day 5: we remind you", and that promise is not
      // subject to the daily-reminder toggle. Permission still is.
      const trialAt = trialReminderAt(now);
      if (trialAt) {
        await api.scheduleNotificationAsync({
          content: buildTrialReminderContent(),
          trigger: { type: api.SchedulableTriggerInputTypes.DATE, date: trialAt },
        });
      }

      const prefs = getPrefs();
      if (!prefs.enabled) return;

      // One dated reminder per day, each written for its own day — see
      // buildReminderContent for why this is not a DAILY repeating trigger.
      const streakNow = computeStreaks(storage.getCorrectRecallDays(), now).current;
      for (let offset = 0; offset < REMINDER_HORIZON_DAYS; offset++) {
        const at = reminderAt(now, offset, prefs.hour, prefs.minute);
        if (at.getTime() <= now) continue; // today's time has passed
        await api.scheduleNotificationAsync({
          content: buildReminderContent(at.getTime(), streakNow),
          trigger: { type: api.SchedulableTriggerInputTypes.DATE, date: at },
        });
      }

      await api.scheduleNotificationAsync({
        content: buildAtRiskContent(now),
        trigger: {
          type: api.SchedulableTriggerInputTypes.DATE,
          date: nextAtRiskAt(now, completedToday()),
        },
      });
    },
    undefined
  );
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function reconcileSoon(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void reconcile();
  }, WORDS_DEBOUNCE_MS);
}

/**
 * A correct recall just landed.
 *
 * Reconciles IMMEDIATELY rather than through the debounce: today has just
 * become complete, and the at-risk nudge for today has to come off the queue
 * now, not three seconds from now. The debounced path still runs afterwards and
 * is harmless, being the same idempotent rebuild.
 */
export function noteCorrectRecall(): void {
  void reconcile();
}

// ----------------------------------------------------------- tap handling

let pendingRoute: NotifRoute | null = null;
const routeListeners = new Set<(route: NotifRoute) => void>();

/**
 * Deliver a tap, or park it.
 *
 * PARKING IS THE COLD-START CASE AND IT IS NOT AN EDGE ONE. Tapping a
 * notification for a killed app launches it, and the response is available
 * before React has mounted anything. There is also no navigator to be "ready":
 * Shell is a hand-rolled useState tab switcher, and during onboarding it is not
 * even rendered (Onboarding renders instead of Shell). So a route with no
 * listener waits here until one subscribes.
 */
function deliverRoute(route: NotifRoute): void {
  if (routeListeners.size === 0) {
    pendingRoute = route;
    return;
  }
  for (const listener of routeListeners) listener(route);
}

/**
 * Subscribing DRAINS a parked route, which is what makes the cold-start path
 * work with no extra call at the subscriber's end.
 */
export function subscribeToNotificationRoute(
  listener: (route: NotifRoute) => void
): () => void {
  routeListeners.add(listener);
  if (pendingRoute !== null) {
    const route = pendingRoute;
    pendingRoute = null;
    listener(route);
  }
  return () => routeListeners.delete(listener);
}

function routeFromResponse(
  response: NotificationsApi.NotificationResponse | null
): void {
  const data = response?.notification.request.content.data;
  const route = data ? (data as { route?: string }).route : undefined;
  if (route === 'review' || route === 'words') deliverRoute(route);
}

// -------------------------------------------------------------------- init

let initialised = false;

/**
 * Wire the listeners and take the first reading. Called from finishBoot, i.e.
 * once there is something on screen.
 *
 * NOT AT MODULE SCOPE, unlike the handler above, and the split is deliberate.
 * The handler is a pure global registration with no dependencies. Everything
 * here reads MMKV through core, so it has to run after initPlatform has filled
 * the storage seam (boot.ts). finishBoot is the same slot refreshCatalog uses,
 * for the same reason: it is real background work, and nothing on screen is
 * waiting for it.
 */
export function initNotifications(): void {
  if (initialised) return;
  initialised = true;

  // No seam means no listeners worth registering and nothing to reconcile.
  // getSeam has already warned by this point.
  const api = getSeam();
  if (!api) return;

  // A tap that launched the app from cold. Read once; expo keeps returning the
  // same response, so re-reading later would re-route on every call.
  void withSeam(
    'getLastNotificationResponseAsync',
    (seamApi) => seamApi.getLastNotificationResponseAsync().then(routeFromResponse),
    undefined
  );

  try {
    api.addNotificationResponseReceivedListener(routeFromResponse);
  } catch (error) {
    warnUnavailable(`addNotificationResponseReceivedListener failed: ${String(error)}`);
  }

  // FOREGROUND IS THE RE-ARM SIGNAL. The at-risk nudge is a one-shot for one
  // day, and the daily reminder's streak copy goes stale, so both need a
  // regular rebuild. Every visit to the app is one.
  AppState.addEventListener('change', (next) => {
    if (next === 'active') void reconcile();
  });

  // Learning data changed: a graded word, a save, a level fill. Debounced,
  // because a review session fires this once per word.
  storage.onWordsChanged(reconcileSoon);

  void reconcile();
}

// --------------------------------------------------------------------- dev

/**
 * DEV ONLY, and kept on purpose: this is how the feature gets filmed.
 *
 * It builds its content through buildDailyContent, so what appears on camera is
 * byte-for-byte what a real 19:00 reminder looks like, including the streak
 * line and the due count. A hand-written "test" string would be the one thing
 * on screen that is not the product.
 *
 * Five seconds is long enough to background the app and catch the banner on the
 * lock screen, which is the shot worth having.
 */
export async function sendTestNotification(): Promise<void> {
  await withSeam(
    'sendTestNotification',
    async (api) => {
      await api.scheduleNotificationAsync({
        content: buildDailyContent(Date.now()),
        trigger: {
          type: api.SchedulableTriggerInputTypes.TIME_INTERVAL,
          seconds: 5,
          repeats: false,
        },
      });
    },
    undefined
  );
}

// --------------------------------------------------------------------- dev

export type DevNotifKind =
  | 'recall'
  | 'train'
  | 'trip'
  | 'newCountry'
  | 'welcome'
  | 'local'
  | 'loro'
  | 'streak'
  | 'freeze'
  | 'newRun'
  | 'evening'
  | 'trial';

/** Each tap moves to the next version of a line, so every variant can be seen. */
let devTap = 0;

/**
 * DEV: send one notification of a given kind, three seconds from now, built
 * from the user's own words and trip like the real ones (Radek, 2026-10-04:
 * "so I don't have to go through the steps"). Where the user has no material
 * yet (no learned word, nothing to train) a sample word stands in.
 */
export async function devSendNotification(kind: DevNotifKind): Promise<void> {
  const now = Date.now();
  const day = dayNumber(now) + devTap++;
  const ctx = copyContext(now, { streak: 5, frozen: false, endedRun: 0 });
  const recall = ctx.recall ?? { text: 'esposa', meaning: 'wife' };
  const trip = { ...ctx.trip, local: ctx.trip.local ?? { word: '¡vale!', meaning: 'OK, sure' } };
  const copies: Record<Exclude<DevNotifKind, 'trial'>, () => NotifCopy | null> = {
    recall: () => recallLine(recall, day),
    train: () => trainLine(ctx.toTrain ?? 'quedemos', trip, day),
    trip: () => tripLine({ ...trip, newCountryNext: false, learnedHere: Math.max(1, trip.learnedHere) }, day),
    newCountry: () =>
      tripLine({ ...trip, city: 'Granada', nextCity: 'Ciudad de México', nextCountry: 'México', newCountryNext: true }, day),
    welcome: () => tripLine({ ...trip, stage: Math.max(1, trip.stage), learnedHere: 0, newCountryNext: false }, day),
    local: () => localLine(trip, day),
    loro: () => loroLine(day),
    streak: () => streakLine(5, day),
    freeze: () => dailyCopy({ ...ctx, frozen: true, streak: 5 }, day),
    newRun: () => dailyCopy({ ...ctx, streak: 0, endedRun: 6 }, day),
    evening: () => atRiskCopy(ctx, day),
  };
  let content: NotificationsApi.NotificationContentInput;
  if (kind === 'trial') content = buildTrialReminderContent();
  else {
    const copy = copies[kind]();
    if (!copy) return;
    content = { title: copy.title, body: copy.body, data: { route: copy.route } };
  }
  await withSeam(
    'devSendNotification',
    async (api) => {
      await api.scheduleNotificationAsync({
        content,
        trigger: { type: api.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 3, repeats: false },
      });
    },
    undefined
  );
}
