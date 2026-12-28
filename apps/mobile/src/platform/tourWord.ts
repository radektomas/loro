import { storageDriver } from './storage';

/**
 * The word the tour brought back. The reminder card says "it comes back
 * tomorrow", so tomorrow's notification names this word and not another one
 * of theirs (notifications.ts copyContext).
 */
const KEY = 'loro.mobile.tour.word';

export function noteTourWord(text: string): void {
  try {
    storageDriver.local.setItem(KEY, text);
  } catch {
    // The notification then names whichever word is due.
  }
}

export function getTourWord(): string | null {
  try {
    return storageDriver.local.getItem(KEY);
  } catch {
    return null;
  }
}
