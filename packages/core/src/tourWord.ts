// Relative and extension-ed: this module loads under plain node for its test.
import { isProperName, lookupGloss, normalizeSurface } from './dictionary.ts';
import { pickReviewTarget, type ReviewLanding } from './occurrences.ts';
import { MIN_TARGET_AUDIBLE_S } from './starter/rounds.ts';
import type { SavedWord, Video } from './types.ts';

/**
 * THE TUTORIAL'S WORD (2026-12-27). The tour asks for one save and then shows
 * that word coming back in another video, so the word it rings has to be one
 * another video says. Measured on the 551-clip catalog: every clip has one.
 */

/** A surface in more of the catalog than this is "que", "para", "como":
    it returns everywhere, and teaches nobody that THEIR word came back. */
const COMMON_SHARE = 0.25;
const MIN_LETTERS = 4;
/** Words with a picture in them. "este" and "quien" return too, but dully. */
const CONTENT_POS = /noun|verb|adj/;
const NOT_CONTENT = /adverb|pronoun|auxiliary/;

const cache = new WeakMap<readonly Video[], ReadonlySet<string>>();

/**
 * Surfaces clearly spoken in at least two embeddable videos (so: in another
 * one than whichever clip is on screen), minus the very common ones. Cached
 * per catalog array, like spokenSurfacesCached.
 */
export function returningSurfaces(videos: readonly Video[]): ReadonlySet<string> {
  const hit = cache.get(videos);
  if (hit) return hit;
  const counts = new Map<string, number>();
  let total = 0;
  for (const video of videos) {
    if (!video.youtubeId) continue;
    total += 1;
    const here = new Set<string>();
    for (const cue of video.cues) {
      for (const word of cue.words) {
        if (word.end - word.start < MIN_TARGET_AUDIBLE_S) continue;
        const s = normalizeSurface(word.text);
        if (s.length >= MIN_LETTERS) here.add(s);
      }
    }
    for (const s of here) counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  // Never below 2, or a tiny catalog would call everything common.
  const most = Math.max(2, total * COMMON_SHARE);
  const returning = new Set<string>();
  for (const [s, n] of counts) if (n >= 2 && n <= most) returning.add(s);
  cache.set(videos, returning);
  return returning;
}

/** Is this word, on this video, one the tutorial can promise will return? */
export function returnsElsewhere(
  video: Video,
  text: string,
  returning: ReadonlySet<string>
): boolean {
  const gloss = lookupGloss(video, text);
  if (!gloss || isProperName(text, gloss)) return false;
  const pos = gloss.pos.toLowerCase();
  return CONTENT_POS.test(pos) && !NOT_CONTENT.test(pos) && returning.has(normalizeSurface(text));
}

/**
 * Where the tutorial shows a saved word again: the newest save that ANOTHER
 * video will really blank, in a video not watched yet when there is one.
 * Null when no other video says any of them, and the tutorial then just ends.
 *
 * A fresh save is due a minute later and the user gets here sooner, so each
 * word is looked up as of its own due time; the caller makes it due for real.
 */
export function pickTourReturn(
  videos: readonly Video[],
  words: SavedWord[],
  watched: ReadonlySet<string>,
  now: number = Date.now()
): { word: SavedWord; landing: ReviewLanding } | null {
  const newest = words.filter((w) => w.source === 'user').sort((a, b) => b.savedAt - a.savedAt);
  for (const word of newest) {
    const elsewhere = videos.filter((v) => v.youtubeId && v.id !== word.videoId);
    const at = Math.max(now, word.dueAt);
    for (const pool of [elsewhere.filter((v) => !watched.has(v.id)), elsewhere]) {
      const landing = pickReviewTarget(pool, word, words, { now: at });
      if (landing?.willBlank) return { word, landing };
    }
  }
  return null;
}
