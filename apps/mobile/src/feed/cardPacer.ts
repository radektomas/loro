import { useEffect, useState } from 'react';
import { isTouring } from '../tour/tour';
import { isReminderAskDue } from './reminderAskBus';

/**
 * ONE CARD AT A TIME, WITH ROOM BETWEEN THEM (Radek, 2026-12-07).
 *
 * Every first-session card already waited for the walkthrough, but not for
 * each other, so the second the tour ended they fired in a row. A 1.9.9
 * trial user, counting from the purchase: tour done at 68 s → reminder ask
 * 68 s → "Later" at 73 s → feedback card 73 s → "This app is extremely
 * overwhelming, too many tutorials all at once". Since 1.9.8, 4 of 5 trial
 * users who reached the feed got the reminder ask in the same second the
 * tour ended, and 2 of those 5 left a 😕.
 *
 * So the asks (the post-purchase reminder, the day-0 feedback, the widget
 * card, the feed's notification explainer) take a slot here first, and a slot is free only when:
 *
 *   - the walkthrough is not running, and AFTER_TOUR_VIDEOS videos have
 *     taken the screen since the last one it ran on;
 *   - no card holds the screen (FeedScreen's promptObscured, mirrored here);
 *   - GAP_VIDEOS videos have passed since the last card closed;
 *   - for anything but the reminder: the reminder is not still waiting. It
 *     goes first; it is the one that brings them back tomorrow.
 *
 * ONE EXCEPTION (2026-12-27): someone who just answered their own word in the
 * tour, right or wrong, gets the reminder ask there and then, and the card is
 * about that word. See noteTourWordAnswered.
 *
 * COUNTED IN VIDEOS, NOT SECONDS. A video reached is the user doing the thing
 * they came for; a clock would pop a card on someone still on the first clip.
 * In memory only: a new launch starts clear, which is what a new launch is.
 */
const AFTER_TOUR_VIDEOS = 2;
const GAP_VIDEOS = 3;

/** 'explainer' is the feed's own notification ask after a right answer
    (RecallHost → maybeAskForPermission). */
export type CardAsk = 'reminder' | 'feedback' | 'widget' | 'explainer';

/**
 * WHERE THEY ARE (2026-12-28, when the shows screen replaced the walkthrough).
 * The walkthrough was what kept every ask off a new user's first minutes, so
 * this does it now: no ask before a part has been finished or a second video
 * reached, none over an end card, and on Home only the reminder, which is a
 * good moment for it: they just finished something and are stopping.
 */
export type FeedStage = 'home' | 'video' | 'ended';
let stage: FeedStage = 'home';
let finishedOne = false;

let videos = 0;
const seen = new Set<string>();
let lastTourVideo = Number.NEGATIVE_INFINITY;
let lastClosedVideo = Number.NEGATIVE_INFINITY;
let obscured = false;
let held = false;
/** The word the tour just brought back, until the reminder card takes it. */
export type TourWordAnswer = { word: string; correct: boolean };
let tourAnswer: TourWordAnswer | null = null;

const listeners = new Set<() => void>();
function changed(): void {
  for (const l of listeners) l();
}

export function subscribeToCardSlot(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A video took the screen in the feed (FeedScreen's watched effect). Before
    feedbackBus's count, so a feedback raise sees this video counted. */
export function noteFeedVideo(videoId: string): void {
  if (seen.has(videoId)) return;
  seen.add(videoId);
  videos += 1;
  if (isTouring()) lastTourVideo = videos;
  changed();
}

/** FeedScreen's promptObscured: any card (ours or not) holds the screen. The
    moment it lets go, the gap starts. */
export function noteCardObscured(next: boolean): void {
  if (next === obscured) return;
  obscured = next;
  if (!next) lastClosedVideo = videos;
  changed();
}

export function cardSlotFree(who: CardAsk): boolean {
  if (held || obscured || isTouring()) return false;
  if (who === 'reminder' && tourAnswer) return true;
  if (stage === 'ended' || (stage === 'home' && who !== 'reminder')) return false;
  if (!finishedOne && videos < AFTER_TOUR_VIDEOS) return false;
  if (videos - lastTourVideo < AFTER_TOUR_VIDEOS) return false;
  if (videos - lastClosedVideo < GAP_VIDEOS) return false;
  if (who !== 'reminder' && isReminderAskDue()) return false;
  return true;
}

export function noteFeedStage(next: FeedStage): void {
  if (next === stage) return;
  stage = next;
  if (next === 'ended') finishedOne = true;
  changed();
}

/** The tour's last beat was answered, and the tour is over. */
export function noteTourWordAnswered(answer: TourWordAnswer): void {
  tourAnswer = answer;
  changed();
}

/** For the reminder card, as it opens: what to be about. Clears it. */
export function takeTourWordAnswer(): TourWordAnswer | null {
  const answer = tourAnswer;
  tourAnswer = null;
  return answer;
}

/** Take the slot for an ask whose opening is async (the reminder checks iOS
    first). False: not now, try on the next change. */
export function claimCardSlot(who: CardAsk): boolean {
  if (!cardSlotFree(who)) return false;
  held = true;
  return true;
}

/** The claimed card is open (promptObscured now holds the screen) or decided
    not to show. Either way the claim itself is over. */
export function releaseCardSlot(): void {
  if (!held) return;
  held = false;
  changed();
}

/** For a card that waits on `blocked` (FeedbackCard): re-reads on every change. */
export function useCardSlotFree(who: CardAsk): boolean {
  const [free, setFree] = useState(() => cardSlotFree(who));
  useEffect(() => {
    const read = () => setFree(cardSlotFree(who));
    read();
    return subscribeToCardSlot(read);
  }, [who]);
  return free;
}
