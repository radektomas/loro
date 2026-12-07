import { CATALOG_BASE_URL } from './config';
import { mmkv } from './storage';
import { getInstallId, track } from './analytics';

/**
 * REMOTE SWITCHES, flipped without a build (Radek, 2026-10-09: "add a remote
 * on/off switch for the Madrid pass … this could be really good for A/B").
 *
 * One small public JSON next to the catalog — config/flags.json in the same
 * public-read bucket, written by scripts/set-paywall-flag.mts with the
 * service key — fetched once per launch and cached. No anon key, no table,
 * no SDK: the same plain GET the catalog pointer already makes.
 *
 *   { "madridPassPercent": 100 }
 *
 * THE MADRID PASS AS AN A/B. madridPassPercent is the share of installs that
 * get "Madrid is free" (paywall/freePass.ts); the rest meet the wall straight
 * after onboarding, as before 1.9.0. 100 = everyone gets the pass (what
 * shipped), 0 = everyone gets the hard wall, 50 = a split.
 *
 * STICKY PER INSTALL. An install's bucket is a hash of its analytics
 * installId (0..99), and the variant it is given is stored the first time it
 * is decided — so a later change to the percent moves NEW installs only and
 * never yanks the pass from someone halfway through Madrid. The decision
 * waits for a real value (cached or fetched): the first launch's onboarding
 * takes minutes, the fetch takes a second, so in practice every install is
 * decided on the live percent. Offline with no cache, the shipped default
 * applies and nothing is stored, so it is decided properly on a later launch.
 *
 * Fails safe: any fetch or parse problem leaves the cache (or the default) in
 * force. A switch that can break the app is worse than no switch.
 */

const FLAGS_URL = `${CATALOG_BASE_URL}/config/flags.json`;
const CACHE_KEY = 'loro.remoteFlags';
const VARIANT_KEY = 'loro.paywallVariant';
const STYLE_KEY = 'loro.paywallStyle';
const DEV_STYLE_KEY = 'dev.paywallStyle';
/** DEV pin. Outside 'loro.' on purpose: the dev menu's "First run as a new
    user" wipes 'loro.*', and the pin must survive it in either order. */
const DEV_VARIANT_KEY = 'dev.paywallVariant';
const FETCH_TIMEOUT_MS = 6000;

/** What shipped before the switch existed: everyone gets the pass. */
const DEFAULT_MADRID_PASS_PERCENT = 100;

export type PaywallVariant = 'madrid' | 'hard';
/** The launch wall's shape: 'multi' = demo → value → price, three pages;
    'single' = the one-page wall that shipped through 1.9.2; 'note' = the
    one-page wall with a note from the Loro team where Loro's "try it for
    free" bubble and the three benefit lines are (Radek, 2026-12-07). */
export type PaywallStyle = 'multi' | 'single' | 'note';
const STYLES: readonly PaywallStyle[] = ['multi', 'single', 'note'];
const isStyle = (v: unknown): v is PaywallStyle => typeof v === 'string' && (STYLES as readonly string[]).includes(v);

/** What a flags file without the field means: the one-page wall, as shipped. */
const DEFAULT_MULTI_PAGE_PERCENT = 0;

/** What a flags file without notePercent means: nobody gets the note. */
const DEFAULT_NOTE_PERCENT = 0;

type Flags = { madridPassPercent: number; multiPagePercent: number; notePercent: number };

const listeners = new Set<() => void>();

function readCache(): Flags | null {
  try {
    const raw = mmkv.getString(CACHE_KEY);
    return raw ? parseFlags(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function parseFlags(raw: unknown): Flags | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = (raw as { madridPassPercent?: unknown }).madridPassPercent;
  if (typeof p !== 'number' || !Number.isFinite(p)) return null;
  const m = (raw as { multiPagePercent?: unknown }).multiPagePercent;
  const n = (raw as { notePercent?: unknown }).notePercent;
  const clamp = (x: number) => Math.min(100, Math.max(0, Math.round(x)));
  const multiPagePercent = typeof m === 'number' && Number.isFinite(m) ? clamp(m) : DEFAULT_MULTI_PAGE_PERCENT;
  return {
    madridPassPercent: clamp(p),
    multiPagePercent,
    // The two style arms share one bucket range, multi first: they can never
    // add up to more than everyone.
    notePercent: typeof n === 'number' && Number.isFinite(n) ? Math.min(clamp(n), 100 - multiPagePercent) : DEFAULT_NOTE_PERCENT,
  };
}

/** Called once per launch from finishBoot. Never throws. */
export async function refreshRemoteFlags(): Promise<void> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(FLAGS_URL, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return;
    const flags = parseFlags(await res.json());
    if (!flags) return;
    mmkv.set(CACHE_KEY, JSON.stringify(flags));
    for (const l of listeners) l();
  } catch {
    // Offline, timeout, bad JSON: keep whatever we had.
  }
}

export function subscribeToRemoteFlags(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 0..99, stable for an install. FNV-1a over the install id (salted per
    test, so the two splits are independent of each other). */
function bucketOf(installId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < installId.length; i++) {
    h ^= installId.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % 100;
}

/**
 * This install's paywall variant. Decided once (on the first call that has a
 * real percent to decide with) and then fixed; the decision is logged as
 * `paywall_variant` so every install, not only the ones that reach a wall,
 * lands in one arm of the test.
 */
export function getPaywallVariant(): PaywallVariant {
  try {
    if (__DEV__) {
      const pinned = mmkv.getString(DEV_VARIANT_KEY);
      if (pinned === 'madrid' || pinned === 'hard') return pinned;
    }
    const stored = mmkv.getString(VARIANT_KEY);
    if (stored === 'madrid' || stored === 'hard') return stored;
    const flags = readCache();
    if (!flags) return DEFAULT_MADRID_PASS_PERCENT >= 100 ? 'madrid' : 'hard';
    const id = getInstallId();
    const bucket = id ? bucketOf(id) : 0;
    const variant: PaywallVariant = bucket < flags.madridPassPercent ? 'madrid' : 'hard';
    mmkv.set(VARIANT_KEY, variant);
    track('paywall_variant', { variant, percent: flags.madridPassPercent, bucket });
    return variant;
  } catch {
    return 'madrid';
  }
}

/**
 * THE SECOND SPLIT: which wall SHAPE an install gets (Radek, 2026-10-12:
 * "multi page paywall converts better … im thinking about AB testing that").
 * Same rules as the Madrid split — sticky once decided, logged once as
 * `paywall_style`, waits for a real percent — but its own bucket (salted), so
 * the two tests cross cleanly: any mix of madridPassPercent and
 * multiPagePercent is a valid experiment.
 */
export function getPaywallStyle(): PaywallStyle {
  try {
    if (__DEV__) {
      const pinned = mmkv.getString(DEV_STYLE_KEY);
      if (isStyle(pinned)) return pinned;
    }
    const stored = mmkv.getString(STYLE_KEY);
    if (isStyle(stored)) return stored;
    const flags = readCache();
    if (!flags) return DEFAULT_MULTI_PAGE_PERCENT >= 100 ? 'multi' : 'single';
    const id = getInstallId();
    const bucket = id ? bucketOf(`style:${id}`) : 0;
    /* One bucket, three ranges: [0, multi) 3-page, [multi, multi+note) the
       team note (2026-12-07), the rest the one-page wall. */
    const style: PaywallStyle =
      bucket < flags.multiPagePercent
        ? 'multi'
        : bucket < flags.multiPagePercent + flags.notePercent
          ? 'note'
          : 'single';
    mmkv.set(STYLE_KEY, style);
    track('paywall_style', { style, percent: flags.multiPagePercent, notePercent: flags.notePercent, bucket });
    return style;
  } catch {
    return 'single';
  }
}

/** DEV: pin or clear this device's wall shape from the dev menu. */
export function setDevPaywallStyle(style: PaywallStyle | null): void {
  if (style) {
    mmkv.set(DEV_STYLE_KEY, style);
  } else {
    mmkv.remove(DEV_STYLE_KEY);
    mmkv.remove(STYLE_KEY);
  }
}

/** DEV: pin or clear this device's variant from the dev menu. */
export function setDevPaywallVariant(variant: PaywallVariant | null): void {
  if (variant) {
    mmkv.set(DEV_VARIANT_KEY, variant);
  } else {
    mmkv.remove(DEV_VARIANT_KEY);
    mmkv.remove(VARIANT_KEY);
  }
}
