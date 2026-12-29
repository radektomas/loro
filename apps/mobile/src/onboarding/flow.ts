import { storage } from '@loro/core/storage';
import { storageDriver } from '../platform/storage';

/**
 * CHECKPOINT H — onboarding: flags, keys, and the gate.
 *
 * WHAT IS PORTED AND WHAT IS NEW. Calibration is the web's, exactly: the same
 * seed list, the same deriveLevel, the same four writes (app/welcome/page.tsx).
 * The conversational screens around it are new design and have no web
 * counterpart. Everything core-owned is imported; nothing in packages/core is
 * modified, and NO new key is added to core's KEYS map — the two mobile-only
 * answers below are written straight through the driver instead.
 */

// ------------------------------------------------------------------- flags

/**
 * FORCE THE FLOW, WHATEVER STORAGE SAYS. Flip to true, save, reload: onboarding
 * runs from screen 1 again.
 *
 * This is the testing lever rather than the reset, and deliberately so — it
 * destroys nothing, so a run under it leaves your saved words, watch log and
 * schedule exactly where they were. It also RE-WRITES the calibration keys on
 * completion, which is the point: you can re-derive a level without wiping the
 * device.
 *
 * What it does NOT test is the gate itself. For that, use the dev reset row at
 * the bottom of Progress — see resetForColdStart.
 */
export const DEV_FORCE_ONBOARDING = false;

/** The same lever from the dev menu: shows the flow once, wipes nothing, and
    lets go when the flow is finished. Outside 'loro.', like the other pins. */
const DEV_ONBOARDING_KEY = 'dev.forceOnboarding';
export function setDevOnboarding(on: boolean): void {
  if (!__DEV__) return;
  if (on) storageDriver.local.setItem(DEV_ONBOARDING_KEY, '1');
  else storageDriver.local.removeItem(DEV_ONBOARDING_KEY);
}

/**
 * WIPE EVERY loro.* KEY AT LAUNCH. Dev builds only, and off by default.
 *
 * DEV_FORCE_ONBOARDING ALONE IS NOT ENOUGH TO RE-TEST THE TASTE REEL, and the
 * reason is not obvious enough to leave anyone to discover it. The walkthrough
 * saves a word on the first run. On the second, storage.saveWordAtBox finds it
 * already there and returns ok WITHOUT touching its schedule — so the word
 * keeps whatever due date the previous run left it with. If that run answered
 * the blank correctly the word is in box 1, due in ten minutes, and core
 * declines to plan it: clip two shows no blank at all and the run looks broken
 * when it is only stale.
 *
 * The real reset is the Progress tab's dev row, and it is out of reach in
 * exactly the state worth testing — Progress lives inside Shell, behind the
 * paywall, so a signed-out tester has no route to it and would have to delete
 * and reinstall the app between runs.
 *
 * So: flip this on, reload, and every run starts from a genuinely cold device.
 * Flip it back off when you are done, or the app forgets everything on every
 * launch, which is a confusing way to test anything else.
 *
 * THE CATALOG SURVIVES. Its keys are deliberately outside the 'loro.'
 * namespace (platform/catalog.ts), so the snapshot on disk is untouched, the
 * reel resolves on the first render, and no re-download is needed to reach the
 * walkthrough.
 *
 * Guarded by __DEV__ as well as by the flag: the bundler inlines it, so the
 * whole block is eliminated from a production build rather than merely skipped.
 */
export const DEV_RESET_ON_LAUNCH = false;

/**
 * Run at MODULE EVAL, not in a component, and that is the point: this has to
 * happen before anything reads storage, and App.tsx's onboarding gate is a lazy
 * useState initialiser that reads it on the very first render. The boot import
 * at the top of App.tsx has already installed the storage seam by the time this
 * module is evaluated, so the driver below is live.
 */
if (__DEV__ && DEV_RESET_ON_LAUNCH) {
  storageDriver.clearByPrefix('loro.');
  olog('DEV_RESET_ON_LAUNCH — wiped all loro.* keys before first render');
}

/**
 * The paywall seam. Dark, and the screen behind it renders NOTHING while it is
 * false — the step is filtered out of the flow entirely, so there is no empty
 * frame to slide through. Same dark-ship pattern as RECALL_ENABLED
 * (recall.ts) and LEVELS_ENABLED (levelBlanks.ts).
 *
 * TURNING THIS ON IS NOT ENOUGH TO CHARGE ANYONE. A real paywall needs IAP,
 * which is a native module and therefore an EAS rebuild; core's
 * entitlements/plans.ts and paywallEvents.ts are also unwired on mobile. The
 * step is a placeholder surface so the flow has the right shape, nothing more.
 */
export const PAYWALL_ENABLED = false;

// -------------------------------------------------------------- mobile keys

/**
 * MOBILE-ONLY MMKV KEYS, and named to say so.
 *
 * These two answers have no web counterpart and nothing reads them YET. They
 * are recorded now because they are cheap to collect during onboarding and
 * impossible to collect afterwards — not because anything is waiting on them.
 *
 * The 'loro.mobile.' prefix is doing real work:
 *   - 'loro.' keeps them inside the account-deletion and switch-user sweeps
 *     (storage.ts clearByPrefix callers). They are user data and should die
 *     with the user's other data.
 *   - '.mobile.' says at a glance that core does not know about them, so
 *     nobody goes looking for them in KEYS and concludes they are missing.
 *
 * Written through the driver rather than through `storage` on purpose: adding
 * a setter to core would mean editing core for a value core does not consume.
 */
export const MOBILE_KEYS = {
  motivation: 'loro.mobile.motivation',
  frequency: 'loro.mobile.frequency',
} as const;

/**
 * MULTI-SELECT, so the stored value is a JSON ARRAY of option ids.
 *
 * Written whole rather than appended to: the screen holds the full selection
 * and commits it once, so there is no read-modify-write to get wrong, and
 * de-selecting is just a shorter array.
 */
export function setMotivation(values: string[]): void {
  storageDriver.local.setItem(MOBILE_KEYS.motivation, JSON.stringify(values));
  olog(`motivation=[${values.join(', ')}] -> ${MOBILE_KEYS.motivation}`);
}

/**
 * Always an array, whatever is on disk.
 *
 * The lone string case is real rather than defensive: this key held a single
 * id before the screen became multi-select, so any device that ran the flow in
 * between has a bare `"travel"` sitting there. Reading it back as one-element
 * array costs three lines and means no migration and no crash. Anything else
 * unparseable reads as no answer.
 */
export function getMotivation(): string[] {
  const raw = storageDriver.local.getItem(MOBILE_KEYS.motivation);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === 'string');
    }
    return typeof parsed === 'string' ? [parsed] : [];
  } catch {
    // Not JSON at all: the pre-array format was the bare id, unquoted.
    return [raw];
  }
}

export function setFrequency(value: string): void {
  storageDriver.local.setItem(MOBILE_KEYS.frequency, value);
  olog(`frequency=${value} -> ${MOBILE_KEYS.frequency}`);
}

export function getFrequency(): string | null {
  return storageDriver.local.getItem(MOBILE_KEYS.frequency);
}

// -------------------------------------------------------------- the gate

/**
 * Should the flow run?
 *
 * storage.isOnboarded() is core's, unchanged, and it is NOT just the flag:
 * it also returns true for anyone with saved words or watched videos
 * (storage.ts:1369-1376). That grandfathering is correct — an existing user
 * must never be dropped back into onboarding because the flag postdates their
 * data — and it is also why a device that has been used for testing will never
 * show this flow until it is wiped.
 */
export function shouldShowOnboarding(): boolean {
  if (DEV_FORCE_ONBOARDING) return true;
  if (__DEV__ && storageDriver.local.getItem(DEV_ONBOARDING_KEY) === '1') return true;
  return !storage.isOnboarded();
}

/**
 * The real reset: wipe every 'loro.' key from both storage layers.
 *
 * NOT setOnboarded(false), and that is the whole reason this exists.
 * isOnboarded() falls back to "has saved words" and "has watched videos", so on
 * any device that has run the feed, clearing the flag alone leaves the gate
 * shut and looks like a bug in the gate. A cold start has to be a cold start.
 *
 * The catalog survives: its keys are deliberately outside the 'loro.'
 * namespace (platform/catalog.ts:42-52), so this costs no re-download.
 *
 * Caller reloads afterwards — module-level caches and React state hold the old
 * values, so wiping without reloading leaves the app running on data that no
 * longer exists.
 */
export function resetForColdStart(): void {
  storageDriver.clearByPrefix('loro.');
  olog('WIPED all loro.* keys — reloading for a cold start');
}

/** Tagged like the other checkpoints' logs so one filter finds the run. */
export function olog(message: string): void {
  console.log(`[loro:H] ${message}`);
}
