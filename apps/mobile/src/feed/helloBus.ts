import { storageDriver } from '../platform/storage';

/**
 * THE SHOW THEY PICKED IN ONBOARDING, UNTIL LORO HAS OFFERED IT (Radek,
 * 2027-01-01). Since Home replaced the video as the first screen, 2 of the
 * first 4 trials on 2.1.0 looked at Home, looked at Progress and never opened
 * a video. Home stays the first screen; Loro leans in and offers the show they
 * already told us they want (HomeHello.tsx).
 *
 * One key: written as onboarding ends, gone once they answer or open anything
 * themselves. Quitting without an answer keeps it for the next launch.
 */
const KEY = 'loro.mobile.homeHello';

export function notePickedShow(show: string): void {
  try {
    storageDriver.local.setItem(KEY, show);
  } catch {}
}

/** The show still to be offered, or null. */
export function waitingHello(): string | null {
  try {
    return storageDriver.local.getItem(KEY);
  } catch {
    return null;
  }
}

export function clearHello(): void {
  try {
    storageDriver.local.removeItem(KEY);
  } catch {}
}

const previews = new Set<(show: string) => void>();
export function subscribeToHelloPreview(listener: (show: string) => void): () => void {
  previews.add(listener);
  return () => {
    previews.delete(listener);
  };
}
/** DEV: Loro leans in on Home now, whatever has been watched on this phone. */
export function devRaiseHomeHello(show: string): void {
  for (const listener of previews) listener(show);
}
