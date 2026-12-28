import type { SavedWord, Video, WordState } from './types.ts';

/**
 * Leitner-box spaced repetition for saved words, plus the blank-selection
 * planner that decides which words appear as fill-in-the-blank prompts
 * inside the feed. Pure functions only — persistence lives in storage.ts.
 */

const MIN = 60_000;
const DAY = 24 * 60 * 60_000;

/**
 * Review intervals per Leitner box 0-6.
 *
 * The two extra early boxes (1 min, 10 min) make a word's FIRST session dense —
 * a freshly saved word comes back almost immediately — without adding anything
 * to the long tail. Boxes 0-2 are the rapid learning phase; boxes 3+ are the
 * calm mastery schedule.
 */
export const BOX_INTERVALS_MS = [
  1 * MIN, //  box 0 — 1 minute
  10 * MIN, // box 1 — 10 minutes
  1 * DAY, //  box 2 — 1 day
  3 * DAY, //  box 3 — 3 days
  7 * DAY, //  box 4 — 7 days
  21 * DAY, // box 5 — 21 days
  60 * DAY, // box 6 — 60 days
];

export const MAX_BOX = BOX_INTERVALS_MS.length - 1;

import { cueWindows, isLongVideo, longBlankCount } from './blankBudget.ts';
import { lockedKeys } from './roadmap.ts';
import { isProperName, lookupGloss } from './dictionary.ts';

/** Blank throttling — the feed must never feel like a test. */
const MAX_BLANKS_PER_VIDEO = 5;
/** On a long video, two recall blanks keep at least this far apart. */
const MIN_RECALL_GAP_S = 12;
const MAX_BLANKS_IN_FIRST_TWO_CUES = 1;
/** Never blank a word saved less than this long ago (matches box 0's interval). */
const MIN_AGE_MS = 1 * MIN;

/**
 * The box at which a word counts as KNOWN — stateForBox's own threshold,
 * exported so progress UI can say "2 of 3 correct" against the same line
 * the state flips on. Three correct answers from a fresh save land exactly
 * here; if this number moves, every "of 3" in the apps moves with it.
 */
export const KNOWN_BOX = 3;

/** The display/merge state a word in `box` carries. Exported for the callers
    that save words directly INTO a box (starter deck, calibration escape
    hatch) so box and state can never disagree. */
export function stateForBox(box: number): WordState {
  if (box >= KNOWN_BOX) return 'known';
  if (box >= 1) return 'learning';
  return 'new';
}

/**
 * The box a word enters when a LEVEL blank (a blue practice gap) is typed
 * correctly on first sight. Box 2: state 'learning', due tomorrow, ONE
 * correct recall from KNOWN_BOX.
 *
 * WHY NOT BOX 4 ANY MORE (2026-09-07). Level fills used to enter at box 4,
 * state 'known', due in a week — "so obvious words never flood the active
 * recall queue". The cost of that shortcut turned out to be the whole
 * Progress page: a user who typed "de" into one blue gap had "de" filed as
 * a word they had LEARNED, forever, with no review ever asked. Measured on
 * the newest real user, 43 of their 58 "learned" words were exactly that —
 * typed once, never seen again — and the top learned word was "de", three
 * times over. The hero number was counting keystrokes.
 *
 * WHY 2 AND NOT 1. Box 1 is ten minutes: a fill would come straight back as
 * a green blank in the same sitting, and at ~3 blue gaps per video that
 * turns every later video into a wall of function-word recalls — the flood
 * the old shortcut was avoiding. Box 2 comes back TOMORROW, which is the
 * return loop the app is trying to build: the reminder says "5 words
 * ready", and they are words the user can get right. One more correct
 * answer, on a different day, and the word crosses into known — which is
 * the only reading of "learned" that means anything.
 */
export const LEVEL_FILL_BOX = 2;

/**
 * Undo the old shortcut for words already on disk.
 *
 * A level fill saved BEFORE LEVEL_FILL_BOX existed sits at box 4, state
 * 'known', with exactly one correct answer and no learnedAt stamp. That
 * shape is unambiguous: a word graded up the ladder from a tap reaches box 4
 * with correct >= 4, and the other direct-to-box path (the starter deck)
 * writes source 'deck' and never a correct count. lastReviewedAt equal to
 * savedAt is the final tell — saveLevelWord stamped both with one `now`.
 *
 * Demoted to LEVEL_FILL_BOX, state 'learning', SCHEDULE UNTOUCHED: the word
 * comes due whenever it was already going to, and the next correct answer
 * earns it properly. Moving dueAt to "tomorrow" would put every legacy fill
 * on a device due at once on update day, which is the flood again.
 *
 * Applied on READ (storage.migrateWord), never as a one-off write: a
 * signed-in device re-hydrates the box-4 row from Supabase on every open,
 * and a one-time rewrite would be undone by the first sync. As a read-side
 * view it holds whatever the row says, and the next graded answer pushes
 * the honest state up. Idempotent by construction — the output does not
 * match the input shape.
 */
export function demoteLegacyLevelFill(word: SavedWord): SavedWord {
  const legacy =
    word.source === 'user' &&
    word.box === 4 &&
    word.state === 'known' &&
    word.correct === 1 &&
    word.incorrect === 0 &&
    word.learnedAt === null &&
    word.lastReviewedAt !== null &&
    word.lastReviewedAt === word.savedAt;
  if (!legacy) return word;
  return { ...word, box: LEVEL_FILL_BOX, state: stateForBox(LEVEL_FILL_BOX) };
}

/** SRS fields for a freshly saved word. */
export function initialSrs(now: number = Date.now()) {
  return {
    state: 'new' as WordState,
    box: 0,
    dueAt: now + BOX_INTERVALS_MS[0],
    correct: 0,
    incorrect: 0,
    lastReviewedAt: null,
    learnedAt: null,
  };
}

/**
 * Slack on the spacing check below: a feed blank asked the instant a word
 * falls due can grade a few ms "early" on a busy thread.
 */
const EARLY_SLACK_MS = 5_000;

/**
 * IS A CORRECT ANSWER RIGHT NOW TOO SOON TO MOVE THE WORD? (Radek,
 * 2026-09-26: "he can just 3 TIMES open the video and write 3 times in the
 * same video and thats not much practise".)
 *
 * The feed only asks a word when it is due, so it could never answer early.
 * The Words tab can: it brings a word forward on demand (storage.reviewNow),
 * which reset the clock too — three writes in a minute made a word
 * "learned". The spacing IS the learning, so a step up now needs the step's
 * own interval to have passed since the LAST ANSWER (lastReviewedAt, which
 * reviewNow does not touch): 1 min after a save or a miss, 10 min, then a
 * day. A never-answered word has no clock and always moves.
 */
export function isEarlyAnswer(word: SavedWord, now: number = Date.now()): boolean {
  if (word.lastReviewedAt === null) return false;
  const wait = BOX_INTERVALS_MS[Math.min(Math.max(word.box, 0), MAX_BOX)];
  return now - word.lastReviewedAt < wait - EARLY_SLACK_MS;
}

/**
 * Apply one review result and return the rescheduled word.
 *
 * A correct answer that is EARLY (isEarlyAnswer) is practice: the word comes
 * back unchanged — same box, same schedule, same lastReviewedAt, so practice
 * never pushes the real review further away. The caller still counts it
 * toward the day (storage.gradeWord). A wrong answer always counts: missing
 * a word is information whenever it happens.
 */
export function grade(
  word: SavedWord,
  wasCorrect: boolean,
  now: number = Date.now()
): SavedWord {
  // Early: the box, the clock and the stats stay. Only the NEXT ASK moves —
  // otherwise a word brought forward (reviewNow) or trained (trainWord) would
  // sit due and be asked on every video until its real step came round.
  if (wasCorrect && isEarlyAnswer(word, now)) {
    return { ...word, dueAt: now + BOX_INTERVALS_MS[Math.min(Math.max(word.box, 0), 2)] };
  }
  if (wasCorrect) {
    const box = Math.min(word.box + 1, MAX_BOX);
    const state = stateForBox(box);
    return {
      ...word,
      box,
      state,
      dueAt: now + BOX_INTERVALS_MS[box],
      correct: word.correct + 1,
      lastReviewedAt: now,
      // The crossing INTO known is the earning moment "learned this week"
      // counts from. Only the transition stamps — a known word reviewed
      // onward (box 3 -> 4) keeps its original date, and a lapse followed by
      // re-earning stamps afresh, which is the honest reading of both.
      learnedAt:
        state === 'known' && word.state !== 'known' ? now : word.learnedAt,
    };
  }
  return {
    ...word,
    box: 0,
    state: 'lapsed',
    dueAt: now + BOX_INTERVALS_MS[0],
    incorrect: word.incorrect + 1,
    lastReviewedAt: now,
  };
}

/**
 * ONE RIGHT ANSWER MOVES THE WORD, NOT ONE COPY OF IT (Radek, 2026-12-28).
 * A word saved from two videos is two rows, and the dots show the least
 * advanced one (roadmap.learnStep), so grading a single row left them still
 * on every other right answer: five answers to learn a word, not three.
 *
 * Copies the answer has caught up with take its step and its clock. A copy
 * further along keeps its own. A miss stays on the row that was asked: that
 * row already speaks for the word, and the others are not proof of a gap.
 *
 * Returns the rows that changed, by their place in `words`.
 */
export function gradeCopies(
  words: readonly SavedWord[],
  target: SavedWord,
  wasCorrect: boolean,
  now: number = Date.now()
): Map<number, SavedWord> {
  const graded = grade(target, wasCorrect, now);
  const changed = new Map<number, SavedWord>();
  const key = normalizeAnswer(target.text);
  // An early answer is practice (grade): the box stays, so there is no step to share.
  const stepped = wasCorrect && graded.box > target.box;
  words.forEach((w, i) => {
    if (w === target) {
      changed.set(i, graded);
      return;
    }
    if (!stepped || w.box >= graded.box || normalizeAnswer(w.text) !== key) return;
    changed.set(i, {
      ...w,
      box: graded.box,
      state: graded.state,
      dueAt: graded.dueAt,
      lastReviewedAt: graded.lastReviewedAt,
      learnedAt: graded.state === 'known' && w.state !== 'known' ? now : w.learnedAt,
    });
  });
  return changed;
}

/**
 * TRAINED — has this word been through the Words tab's practice set (or
 * been answered anywhere)? A fresh save is 'new'.
 *
 * This USED TO GATE THE FEED (1.6.0 → 1.9.7): a fresh save stayed out of
 * the recall blanks until it was trained in Words (Radek, 2026-09-26: "the
 * user trains through them and after that they start showing in the feed").
 * Measured 2026-11-24 on 210 store installs since 2026-10-14: 11 ever did a
 * practice set (90 sets, 50 of them one person), so almost no saved word
 * ever came back — and saving a word is the one behaviour that separated
 * returners from one-day users (67% vs 31%, 2026-09-07). Radek, 2026-11-24:
 * the feed asks saved words on its own again. Training stays a shortcut.
 */
export function isTrained(word: SavedWord): boolean {
  return word.state !== 'new';
}

/** First trip into the feed after training: soon, so the loop is felt. */
export const TRAINED_FIRST_ASK_MS = BOX_INTERVALS_MS[1];

/**
 * The practice set passed: the word is LEARNED (Radek: "when he trains the
 * word by exercise in the words tab it becomes learned and then he practises
 * in the feed"). Known box, stamped, and due in the feed in ten minutes.
 * From there the early rule spaces it: the feed asks it at 10 min, then
 * daily, and it climbs past the known box only once three days have passed
 * since training — the feed is where it is kept, not where it is earned.
 * A word already learned is left alone (practice).
 */
export function trainWord(word: SavedWord, now: number = Date.now()): SavedWord {
  if (word.state === 'known') return word;
  return {
    ...word,
    box: Math.max(word.box, KNOWN_BOX),
    state: 'known',
    dueAt: now + TRAINED_FIRST_ASK_MS,
    correct: word.correct + 1,
    lastReviewedAt: now,
    learnedAt: now,
  };
}

/**
 * Normalise for answer grading and word matching: lowercase, strip accents
 * (NFD + remove combining marks) and surrounding punctuation. "¡Están!" and
 * "estan" compare equal.
 */
export function normalizeAnswer(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
}

/** Three-way grade for a typed answer. 'almost' is a spelling near-miss. */
export type AnswerMatch = 'correct' | 'almost' | 'wrong';

/**
 * Classic two-row Levenshtein distance. Inputs are short, already-normalised
 * words, so the quadratic DP is nowhere near a cost concern.
 */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const sub = prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, sub);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

/**
 * Grade a typed answer with a near-miss tier. Both sides pass through
 * normalizeAnswer first, so accents, case and edge punctuation are already
 * forgiven — 'almost' is spelling-only, on top of that forgiveness.
 *
 * The rule, on the normalised expected length L:
 *  - L < 4: never 'almost'. One edit on "el"/"es"/"tu" is a different word,
 *    and the dangerous accent pairs (el/él, esta/está) are already folded to
 *    'correct' by normalizeAnswer.
 *  - 4 <= L <= 7: 'almost' iff distance <= 1.
 *  - L >= 8: 'almost' iff distance <= 2. Plain Levenshtein prices a
 *    transposition at 2, so "nesecito" -> "necesito" lands here — that is the
 *    reason for the 2-at-8 tier.
 *
 * Downstream grading treats 'almost' as correct (the caller maps it); the
 * three-way value exists for the UI, which shows yellow plus the exact
 * spelling instead of the green celebration.
 */
export function matchAnswer(answer: string, expected: string): AnswerMatch {
  const a = normalizeAnswer(answer);
  const e = normalizeAnswer(expected);
  if (!a || !e) return 'wrong';
  if (a === e) return 'correct';
  const limit = e.length >= 8 ? 2 : e.length >= 4 ? 1 : 0;
  if (limit === 0 || Math.abs(a.length - e.length) > limit) return 'wrong';
  return levenshtein(a, e) <= limit ? 'almost' : 'wrong';
}

/**
 * A word with no audible span was never heard, so it can't be recalled.
 *
 * Exported because the REVIEW lookups in occurrences.ts must agree with the
 * planner about which words can be asked. They used the hear-it player's
 * 0.2s floor (a word you press play to LISTEN to needs to last), and the
 * gap between the two bit on device (2026-09-07): "dominas", 0.18s on the
 * timing track, was blanked by the feed whenever its video came up and yet
 * reported as "not in a video" by the review picker and skipped by "most
 * urgent" — the planner would ask it, the landing logic could not find it.
 */
export const MIN_AUDIBLE_S = 0.05;

/** Pick the more urgent of two saved words: lowest box, then earliest due. */
function moreUrgent(a: SavedWord, b: SavedWord | undefined): boolean {
  return !b || a.box < b.box || (a.box === b.box && a.dueAt < b.dueAt);
}

/**
 * The asked-for word's saved record and its earliest audible cue in this
 * video — null if the video never says it, or if the word is not due.
 */
function locateAsked(
  video: Video,
  allWords: SavedWord[],
  text: string,
  now: number
): { cueIndex: number; word: SavedWord; key: string } | null {
  const key = normalizeAnswer(text);
  if (!key) return null;
  let word: SavedWord | undefined;
  for (const w of allWords) {
    // Due-ness still applies; MIN_AGE_MS deliberately does not — see the note
    // on opts.first below.
    if (w.dueAt > now) continue;
    if (normalizeAnswer(w.text) !== key) continue;
    if (moreUrgent(w, word)) word = w;
  }
  if (!word) return null;
  for (let ci = 0; ci < video.cues.length; ci++) {
    for (const spoken of video.cues[ci].words) {
      if (spoken.end - spoken.start <= MIN_AUDIBLE_S) continue;
      if (normalizeAnswer(spoken.text) === key) return { cueIndex: ci, word, key };
    }
  }
  return null;
}

/**
 * Decide which cue positions of `video` become blanks right now.
 * Returns cueIndex -> the word to blank. Rules:
 *  - only due words (dueAt <= now) saved at least 1 minute ago, and only
 *    words the roadmap has opened (roadmap.ts)
 *  - a word is reviewable in ANY video that speaks it, not just the one it
 *    was saved from (see below)
 *  - one blank per cue, and never the same word twice in one video; where
 *    several words compete, the lowest box wins
 *  - at most one blank within the first two cues
 *  - at most five blanks per video; a long video carries more, spread over
 *    its whole length (placeAcross)
 * Words not chosen simply stay due for a later video.
 *
 * `opts.first` NAMES THE WORD THE USER ASKED TO REVIEW, and it changes the
 * shape of the plan rather than just its contents: that word is placed at its
 * earliest audible cue, exempt from every cap, and NOTHING BEFORE IT IS
 * BLANKED. Both halves are the point. Without the exemption a word can be
 * spoken on screen and never asked, because five more urgent words got there
 * first; without the truncation the user tapped "review THIS word" and then
 * had to answer three other people's words before reaching it. It must still
 * be DUE — a graded word does not come back because the feed once jumped here
 * — but the one-minute grace after saving is waived, since asking for a word
 * by name is a louder signal than the clock.
 *
 * WHY REVIEW IS CROSS-VIDEO. This used to require `w.videoId === video.id`,
 * which quietly disabled spaced repetition: the feed is a finite list that
 * does not repeat, so once a slide scrolled past, its words could never come
 * up again and the whole Leitner schedule (1 min -> 60 days) scheduled
 * reviews that could never fire. Matching on the spoken word instead means a
 * word saved today genuinely returns in tomorrow's feed — measured on the
 * first 30 published videos, 21% of teachable words recur across videos, and
 * that share grows with the catalog.
 *
 * The saved word keeps its ORIGIN videoId — it is the same review item, seen
 * somewhere new — so grading, storage keys and /vocab attribution are all
 * unchanged. The known cost is that the prompt shows the gloss from where the
 * word was first met, which can read slightly off for a word used in another
 * sense elsewhere. Accepted deliberately: a slightly-off prompt beats a
 * review that never happens.
 */
export function computeBlankPlan(
  video: Video,
  allWords: SavedWord[],
  now: number = Date.now(),
  opts: { first?: string } = {}
): Map<number, SavedWord> {
  // The most urgent due review per distinct word. Saving the same word from
  // two videos creates two entries (storage keys on text+videoId); they are
  // one thing to practise, so they compete rather than both being blanked.
  //
  // Words the roadmap has not reached yet are not asked (roadmap.ts). The
  // asked-for word below is exempt: naming a word is louder than the path.
  //
  // A fresh save IS asked — no training first (see isTrained for why that
  // gate went): due a minute after saving, then 10 min, then tomorrow, and
  // the third right answer files it as learned (grade).
  const locked = lockedKeys(allWords);
  const dueByText = new Map<string, SavedWord>();
  for (const w of allWords) {
    if (w.dueAt > now || now - w.savedAt < MIN_AGE_MS) continue;
    const key = normalizeAnswer(w.text);
    if (!key || locked.has(key)) continue;
    if (moreUrgent(w, dueByText.get(key))) dueByText.set(key, w);
  }
  const asked = opts.first ? locateAsked(video, allWords, opts.first, now) : null;
  if (dueByText.size === 0 && !asked) return new Map();

  const plan = new Map<number, SavedWord>();
  const used = new Set<string>();
  let inFirstTwo = 0;

  // The asked-for word goes in first and decides where the rest of the plan
  // starts, so it is the first blank the user meets.
  let from = 0;
  if (asked) {
    plan.set(asked.cueIndex, asked.word);
    used.add(asked.key);
    if (asked.cueIndex < 2) inFirstTwo++;
    from = asked.cueIndex + 1;
  }

  if (isLongVideo(video)) {
    placeAcross(video, dueByText, plan, used, from);
    return plan;
  }

  for (let ci = from; ci < video.cues.length; ci++) {
    if (plan.size >= MAX_BLANKS_PER_VIDEO) break;
    if (ci < 2 && inFirstTwo >= MAX_BLANKS_IN_FIRST_TWO_CUES) continue;

    let chosen: SavedWord | undefined;
    let chosenKey = '';
    for (const word of video.cues[ci].words) {
      if (word.end - word.start <= MIN_AUDIBLE_S) continue;
      const key = normalizeAnswer(word.text);
      if (!key || used.has(key)) continue;
      const candidate = dueByText.get(key);
      // A saved name (someone tapped "Peppa") is never blanked: no Spanish to recall.
      if (candidate && isProperName(word.text, lookupGloss(video, word.text))) continue;
      if (candidate && moreUrgent(candidate, chosen)) {
        chosen = candidate;
        chosenKey = key;
      }
    }
    if (!chosen) continue;

    plan.set(ci, chosen);
    used.add(chosenKey);
    if (ci < 2) inFirstTwo++;
  }
  return plan;
}

/**
 * A LONG VIDEO'S RECALL BLANKS, ACROSS ITS WHOLE LENGTH (Radek, 2026-12-28:
 * "Peppa has words like the first 1 minute, after that no green words").
 * Each word is asked once per video, and it used to be at the first cue that
 * says it. Everyday words are all said early, so they were spent by minute
 * two. Now the video is cut into as many even windows as there are words to
 * ask, one blank in each, like the level planner; what a window could not
 * take goes wherever there is still room. Adds to `plan` and `used`.
 */
function placeAcross(
  video: Video,
  due: ReadonlyMap<string, SavedWord>,
  plan: Map<number, SavedWord>,
  used: Set<string>,
  from: number
): void {
  const cap = Math.max(MAX_BLANKS_PER_VIDEO, longBlankCount(video));
  /** Each due word this video says from here on, with the cues that say it. */
  const cuesOf = new Map<string, number[]>();
  for (let ci = from; ci < video.cues.length; ci++) {
    for (const word of video.cues[ci].words) {
      if (word.end - word.start <= MIN_AUDIBLE_S) continue;
      const key = normalizeAnswer(word.text);
      if (!key || used.has(key) || !due.has(key)) continue;
      // A saved name (someone tapped "Peppa") is never blanked.
      if (isProperName(word.text, lookupGloss(video, word.text))) continue;
      const cues = cuesOf.get(key);
      if (!cues) cuesOf.set(key, [ci]);
      else if (cues[cues.length - 1] !== ci) cues.push(ci);
    }
  }

  const open = (ci: number): boolean => {
    if (plan.has(ci)) return false;
    for (const planned of plan.keys()) {
      if (ci < 2 && planned < 2) return false;
      if (Math.abs(video.cues[ci].start - video.cues[planned].start) < MIN_RECALL_GAP_S) return false;
    }
    return true;
  };
  const put = (ci: number, key: string): void => {
    plan.set(ci, due.get(key)!);
    used.add(key);
    cuesOf.delete(key);
  };

  const windows = Math.min(cap - plan.size, cuesOf.size);
  for (const [start, end] of cueWindows(video.cues.length, from, windows)) {
    let at = -1;
    let chosen: string | null = null;
    for (const [key, cues] of cuesOf) {
      const ci = cues.find((c) => c >= start && c < end && open(c));
      if (ci === undefined) continue;
      if (chosen === null || moreUrgent(due.get(key)!, due.get(chosen)!)) {
        chosen = key;
        at = ci;
      }
    }
    if (chosen !== null) put(at, chosen);
  }
  for (const [key, cues] of [...cuesOf]) {
    if (plan.size >= cap) break;
    const ci = cues.find(open);
    if (ci !== undefined) put(ci, key);
  }
}

/** Human next-due label: "now", "in 8 min", "in 3 hours", "in 2 days". */
export function formatDue(dueAt: number, now: number = Date.now()): string {
  const diff = dueAt - now;
  if (diff <= 0) return 'due now';
  const minutes = Math.round(diff / MIN);
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(diff / (60 * MIN));
  if (hours < 24) return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  const days = Math.round(diff / DAY);
  return `in ${days} ${days === 1 ? 'day' : 'days'}`;
}
