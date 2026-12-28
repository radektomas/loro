import { getCatalog } from '@loro/core/catalog';
import type { ReviewLanding } from '@loro/core/occurrences';
import { storage } from '@loro/core/storage';
import { pickTourReturn } from '@loro/core/tourWord';
import type { SavedWord } from '@loro/core/types';
import { requestReviewTarget, reviewOpensAt } from '../feed/reviewTarget';
import { makeDueNow } from '../onboarding/walkthrough';
import { track } from '../platform/analytics';
import { noteTourWord } from '../platform/tourWord';
import { getTourStep, setTourStep } from './tour';

/**
 * "YOUR WORD IS BACK" (Radek, 2026-12-27) — the walkthrough's last beat. Of 16
 * buyers, 12 saved a word on day 0 and 2 ever met it again that day: the tour
 * said "it comes back in your videos" and then let them leave before it did.
 * So now it shows them, through the same landing a review uses.
 */
export type TourReturn = { word: SavedWord; landing: ReviewLanding };

/** `right`/`wrong` answered it; the rest ended the tour without an answer. */
export type TourBackOutcome = 'right' | 'wrong' | 'swiped' | 'not_loaded' | 'no_video';

let target: { videoId: string; word: string } | null = null;

export function tourBackTarget(): { videoId: string; word: string } | null {
  return target;
}

export function findTourReturn(): TourReturn | null {
  return pickTourReturn(getCatalog(), storage.getSavedWords(), new Set(storage.getWatchedVideoIds()));
}

/** What to have the player buffer while they look at Words. */
export function tourReturnVideo(found: TourReturn): { youtubeId: string; at: number; poster: string } | null {
  const video = getCatalog().find((v) => v.id === found.landing.videoId);
  if (!video?.youtubeId) return null;
  return { youtubeId: video.youtubeId, at: reviewOpensAt(found.landing.startsAt), poster: video.poster };
}

/** The caller shows the feed next. With nowhere to go, the tour is over. */
export function startTourBack(found: TourReturn | null): void {
  if (!found || !makeDueNow(found.word.text, found.word.videoId)) {
    track('tour_back', { outcome: 'no_video' });
    setTourStep('done');
    return;
  }
  const { word, landing } = found;
  target = { videoId: landing.videoId, word: word.text };
  requestReviewTarget({ videoId: landing.videoId, word: word.text, startsAt: landing.startsAt });
  noteTourWord(word.text);
  setTourStep('back');
}

/** Swiped away, or the video never came: no more to show. */
export function endTourBack(outcome: 'swiped' | 'not_loaded'): void {
  if (getTourStep() !== 'back') return;
  track('tour_back', { outcome });
  setTourStep('done');
}
