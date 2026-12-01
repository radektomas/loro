import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeLevelBlankPlan,
  MAX_USER_LEVEL,
  TIER_LEARNED,
  TIERS,
  applyRecallLevelCredit,
  tierForLearned,
  wordLevel,
} from './levels.ts';
import type { Cue, Gloss, SavedWord, Video } from './types.ts';
import { WORD_BANDS } from './catalog/wordBands.ts';

/**
 * Band anchors used by the fixtures below — A2 toalla, B1 lograr, B2
 * calzado, C1 vejiga — picked from the real CEFR table (catalog/wordBands.ts) so the tests exercise the
 * shipped data rather than a parallel universe. Asserted below, so a
 * regenerated table that moves one of these fails loudly here instead of
 * silently weakening every test that builds on it.
 */
const BAND_1 = 'casa';
const BAND_2 = 'toalla';
const BAND_3 = 'lograr';
const BAND_4 = 'calzado';
const BAND_5 = 'vejiga';

const gloss = (lemma: string): Gloss => ({
  lemma,
  pos: 'noun',
  note: null,
  glosses: { en: `${lemma}-gloss` },
});

/** One cue per word list, timed so nothing is a zero-length artifact. */
const cue = (words: string[], at: number): Cue => ({
  start: at,
  end: at + 1,
  words: words.map((text, i) => ({
    text,
    start: at + i * 0.1,
    end: at + i * 0.1 + 0.09,
  })),
  translations: { en: 'line' },
});

/**
 * Filler occupies a cue without ever being a candidate: it is deliberately
 * left OUT of the dictionary below, so it has no gloss and therefore no
 * prompt. (It would otherwise count as band 5 — unlisted — and quietly
 * satisfy the very fallback these tests are trying to pin down.)
 */
const FILLER_WORD = 'xxxx';

/** A video whose cue i (0-based) holds the words at cueWords[i]. */
function video(cueWords: string[][], dictWords?: string[]): Video {
  const all = (dictWords ?? [...new Set(cueWords.flat())]).filter(
    (w) => w !== FILLER_WORD
  );
  return {
    id: 'v1',
    src: '',
    poster: '',
    creator: 'test',
    author: { kind: 'none' },
    level: 'A2',
    cues: cueWords.map((w, i) => cue(w, i)),
    dictionary: Object.fromEntries(all.map((w) => [w, gloss(w)])),
  } as Video;
}

/** A cue that holds space without offering a candidate. */
const filler = [FILLER_WORD];

describe('band anchors used by these tests', () => {
  it('sit in the bands the tests assume', () => {
    assert.equal(wordLevel(BAND_1), 1);
    assert.equal(wordLevel(BAND_2), 2);
    assert.equal(wordLevel(BAND_3), 3);
    assert.equal(wordLevel(BAND_4), 4);
    assert.equal(wordLevel(BAND_5), 5);
  });

  it('leaves filler out of the dictionary, so it is never a candidate', () => {
    const v = video([filler, filler, filler, filler]);
    assert.equal(computeLevelBlankPlan(v, 5, [], 'en').size, 0);
  });
});

describe('computeLevelBlankPlan — band selection', () => {
  it('prefers the exact band when the video has it', () => {
    const v = video([filler, filler, [BAND_1, BAND_2], filler, filler]);
    const plan = computeLevelBlankPlan(v, 2, [], 'en');
    assert.equal(plan.get(2)?.text, BAND_2);
    assert.equal(plan.get(2)?.level, 2);
  });

  it('falls back to a nearby band when the exact band is absent', () => {
    // A level-3 user, nothing from band 3 anywhere in the video.
    const v = video([filler, filler, [BAND_2], filler, filler]);
    const plan = computeLevelBlankPlan(v, 3, [], 'en');
    assert.equal(plan.get(2)?.text, BAND_2);
    // Reports the word's OWN band, not the user's level — the tier chip
    // must not claim a band-2 word is band-3 practice.
    assert.equal(plan.get(2)?.level, 2);
  });

  it('prefers the easier band over the harder one at equal distance', () => {
    // Level 4: band 3 and band 5 are both one step away.
    const v = video([filler, filler, [BAND_5, BAND_3], filler, filler]);
    const plan = computeLevelBlankPlan(v, 4, [], 'en');
    assert.equal(plan.get(2)?.text, BAND_3);
  });

  it('still plans blanks at the top of the ladder, above the word bands', () => {
    // THE REGRESSION: word bands stop at 5 but the tier ladder goes to 6, so
    // an exact-match rule gave a Nativo zero blue words on every video.
    const v = video([filler, filler, [BAND_5], filler, filler]);
    const plan = computeLevelBlankPlan(v, MAX_USER_LEVEL, [], 'en');
    assert.equal(plan.size, 1);
    assert.equal(plan.get(2)?.text, BAND_5);
  });

  it('plans nothing when the video offers no glossable candidate at all', () => {
    // 'xxxx' is in no band list, but it is also absent from the dictionary,
    // so it has no prompt to show.
    const v = video([filler, filler, filler, filler], []);
    assert.equal(computeLevelBlankPlan(v, 3, [], 'en').size, 0);
  });
});

describe('computeLevelBlankPlan — placement rules survive the fallback', () => {
  it('never blanks the first two cues', () => {
    const v = video([[BAND_1], [BAND_1], filler, filler]);
    const plan = computeLevelBlankPlan(v, 1, [], 'en');
    assert.equal(plan.has(0), false);
    assert.equal(plan.has(1), false);
  });

  it('leaves a gap between two blanks, including across fallback passes', () => {
    // Cue 2 is band 1 (exact for a level-1 user); cue 3 is band 5, which only
    // a later pass reaches — it must still respect the gap against cue 2.
    const v = video([filler, filler, [BAND_1], [BAND_5], [BAND_5]]);
    const plan = computeLevelBlankPlan(v, 1, [], 'en');
    const cues = [...plan.keys()].sort((a, b) => a - b);
    for (let i = 1; i < cues.length; i++) {
      assert.ok(cues[i] - cues[i - 1] >= 2, `cues ${cues} are too close`);
    }
  });

  it('honours the per-video cap', () => {
    const many = Array.from({ length: 12 }, () => [BAND_1]);
    const plan = computeLevelBlankPlan(video(many), 1, [], 'en');
    assert.ok(plan.size <= 3, `expected <= 3 for 12 cues, got ${plan.size}`);
  });

  it('never claims a cue the SRS plan already owns', () => {
    const v = video([filler, filler, [BAND_1], filler, [BAND_1], filler]);
    const plan = computeLevelBlankPlan(v, 1, [], 'en', new Set([2]));
    assert.equal(plan.has(2), false);
  });

  it('never blanks a word the user has already saved', () => {
    const saved = [{ text: BAND_1 } as SavedWord];
    const v = video([filler, filler, [BAND_1], filler]);
    assert.equal(computeLevelBlankPlan(v, 1, saved, 'en').size, 0);
  });

  it('never blanks the same word twice in one video', () => {
    const v = video([filler, filler, [BAND_1], filler, [BAND_1], filler, [BAND_2]]);
    const plan = computeLevelBlankPlan(v, 1, [], 'en');
    const texts = [...plan.values()].map((w) => w.text);
    assert.equal(new Set(texts).size, texts.length);
  });

  it('skips zero-length words — they were never audible', () => {
    const v = video([filler, filler, [BAND_1], filler]);
    v.cues[2].words[0] = { text: BAND_1, start: 2, end: 2 };
    assert.equal(computeLevelBlankPlan(v, 1, [], 'en').size, 0);
  });
});

describe('computeLevelBlankPlan — the opening blank', () => {
  it('blanks the opening cue first when asked, ahead of the usual start', () => {
    const v = video([[BAND_1], [BAND_1], filler, filler, [BAND_1], filler]);
    const plan = computeLevelBlankPlan(v, 1, [], 'en', new Set(), new Set(), 1);
    assert.equal(plan.has(1), true);
    assert.equal(plan.has(0), false);
  });

  it('falls back across bands for the opening cue', () => {
    const v = video([filler, [BAND_5], filler, filler]);
    const plan = computeLevelBlankPlan(v, 1, [], 'en', new Set(), new Set(), 1);
    assert.equal(plan.get(1)?.text, BAND_5);
  });

  it('keeps the gap and the cap with the opening blank in the plan', () => {
    const many = Array.from({ length: 12 }, () => [BAND_1]);
    const plan = computeLevelBlankPlan(video(many), 1, [], 'en', new Set(), new Set(), 1);
    const cues = [...plan.keys()].sort((a, b) => a - b);
    assert.equal(cues[0], 1);
    assert.ok(plan.size <= 3, `expected <= 3 for 12 cues, got ${plan.size}`);
    for (let i = 1; i < cues.length; i++) {
      assert.ok(cues[i] - cues[i - 1] >= 2, `cues ${cues} are too close`);
    }
  });

  it('yields the opening cue to the SRS plan', () => {
    const v = video([filler, [BAND_1], filler, filler]);
    const plan = computeLevelBlankPlan(v, 1, [], 'en', new Set([1]), new Set(), 1);
    assert.equal(plan.has(1), false);
  });

  it('changes nothing when not asked', () => {
    const v = video([[BAND_1], [BAND_1], filler, filler]);
    assert.equal(computeLevelBlankPlan(v, 1, [], 'en').has(1), false);
  });
});

describe('applyRecallLevelCredit', () => {
  it('is half a level blank and never demotes', () => {
    const r = applyRecallLevelCredit({ level: 2, meter: 0 });
    assert.deepEqual([r.level, r.meter, r.leveledUp, r.leveledDown], [2, 10, false, false]);
  });

  it('ten correct recalls climb a level', () => {
    let state = { level: 1, meter: 0 };
    let ups = 0;
    for (let i = 0; i < 10; i++) {
      const r = applyRecallLevelCredit(state);
      state = { level: r.level, meter: r.meter };
      if (r.leveledUp) ups++;
    }
    assert.equal(ups, 1);
    assert.equal(state.level, 2);
  });

  it('stops at the top of the ladder with a full meter', () => {
    const r = applyRecallLevelCredit({ level: MAX_USER_LEVEL, meter: 95 });
    assert.equal(r.level, MAX_USER_LEVEL);
    assert.equal(r.meter, 100);
    assert.equal(r.leveledUp, false);
  });
});

describe('tierForLearned — the ladder on words learned', () => {
  it('has one threshold per tier, starting at zero and rising', () => {
    assert.equal(TIER_LEARNED.length, TIERS.length);
    assert.equal(TIER_LEARNED[0], 0);
    for (let i = 1; i < TIER_LEARNED.length; i++) assert.ok(TIER_LEARNED[i] > TIER_LEARNED[i - 1]);
  });

  it('starts at the bottom with nothing learned', () => {
    const t = tierForLearned(0);
    assert.equal(t.tier.name, 'Guiri');
    assert.equal(t.next?.name, 'Turista');
    assert.deepEqual([t.have, t.need, t.meter], [0, 25, 0]);
  });

  it('crosses a threshold exactly at it, and never shows 100% short of the next', () => {
    assert.equal(tierForLearned(24).tier.name, 'Guiri');
    assert.equal(tierForLearned(24).meter, 96);
    assert.equal(tierForLearned(25).tier.name, 'Turista');
    assert.equal(tierForLearned(25).meter, 0);
    assert.equal(tierForLearned(74).meter, 98);
    assert.equal(tierForLearned(149).tier.name, 'Se Defiende');
  });

  it('tops out at Nativo with a full meter and no next', () => {
    const t = tierForLearned(600);
    assert.equal(t.tier.name, 'Nativo');
    assert.equal(t.next, null);
    assert.equal(t.meter, 100);
    assert.equal(tierForLearned(5000).tier.name, 'Nativo');
  });

  it('tolerates bad input', () => {
    assert.equal(tierForLearned(-3).tier.name, 'Guiri');
    assert.equal(tierForLearned(30.7).have, 30);
  });
});

/** A distinct real band-5 (C1) word per index — only banded words are ever asked. */
const BAND_5_WORDS = Object.keys(WORD_BANDS).filter((w) => WORD_BANDS[w] === 5 && w !== BAND_5);
const letters = (i: number): string => BAND_5_WORDS[i];

describe('computeLevelBlankPlan — long videos', () => {
  // 200 one-second cues: a 200s video, well over LONG_VIDEO_S. Every cue
  // offers one distinct band-5 word, so a band-5 user can be asked
  // anywhere — the question is WHERE the planner chooses to ask.
  const long = video(Array.from({ length: 200 }, (_, i) => [FILLER_WORD, letters(i)]));

  it('budgets by length and spreads the blanks across the whole run', () => {
    const plan = computeLevelBlankPlan(long, 5, [], 'en');
    assert.equal(plan.size, 6); // floor(200 / 30)
    const cues = [...plan.keys()].sort((a, b) => a - b);
    assert.ok(cues[0] >= 2);
    assert.ok(cues[cues.length - 1] >= 160, `last blank at cue ${cues[cues.length - 1]}`);
    for (let i = 1; i < cues.length; i++) assert.ok(cues[i] - cues[i - 1] >= 20);
  });

  it('leaves a short video exactly as it was', () => {
    const short = video(Array.from({ length: 20 }, (_, i) => [FILLER_WORD, letters(i)]));
    const plan = computeLevelBlankPlan(short, 5, [], 'en');
    assert.equal(plan.size, 4);
  });
});

/**
 * WHAT IS WORTH PRACTISING. Unlisted words are band 5, and at the top of
 * the ladder band 5 comes first — so without a gate the first unlisted word
 * of a cue was blanked, and in Peppa that was "Pig", "Peppa", "eh". The gloss
 * says what a word is; the planner listens.
 */
describe('computeLevelBlankPlan — only real vocabulary', () => {
  const NAME_NOTE: Gloss = { lemma: 'Peppa', pos: 'noun', note: 'proper noun', glosses: { en: 'Peppa' } };
  const NAME_LEMMA: Gloss = { lemma: 'Pig', pos: 'noun', note: null, glosses: { en: 'Pig' } };
  const INTERJ: Gloss = { lemma: 'eh', pos: 'interj', note: null, glosses: { en: 'eh' } };
  const FILLER_NOTE: Gloss = { lemma: 'ah', pos: 'other', note: 'filler word', glosses: { en: 'ah' } };
  const OTHER_UNLISTED: Gloss = { lemma: 'zzqqyy', pos: 'other', note: null, glosses: { en: 'huh' } };

  const withDict = (v: Video, entries: Record<string, Gloss>): Video => ({
    ...v,
    dictionary: { ...v.dictionary, ...entries },
  });

  it('skips names — by note, and by a capitalised lemma with no note', () => {
    const v = withDict(video([filler, filler, ['Peppa', 'Pig', BAND_5], filler]), {
      peppa: NAME_NOTE,
      pig: NAME_LEMMA,
    });
    const plan = computeLevelBlankPlan(v, 5, [], 'en');
    assert.equal(plan.get(2)?.text, BAND_5);
  });

  it('skips interjections and fillers, however the gloss files them', () => {
    const v = withDict(video([filler, filler, ['eh', 'ah', BAND_5], filler]), {
      eh: INTERJ,
      ah: FILLER_NOTE,
    });
    assert.equal(computeLevelBlankPlan(v, 5, [], 'en').get(2)?.text, BAND_5);
  });

  it('never asks a word no band lists, nor a number', () => {
    const v = withDict(video([filler, filler, ['zzqqyy', 'doscientos'], filler]), {
      zzqqyy: { lemma: 'zzqqyy', pos: 'noun', note: null, glosses: { en: 'catheter' } },
      doscientos: { lemma: 'doscientos', pos: 'num', note: null, glosses: { en: '200' } },
    });
    assert.equal(computeLevelBlankPlan(v, 5, [], 'en').size, 0);
  });

  it('never asks grammar glue or a pronoun', () => {
    const v = withDict(video([filler, filler, ['te', 'lo'], filler]), {
      te: { lemma: 'te', pos: 'pron', note: null, glosses: { en: 'you' } },
      lo: { lemma: 'lo', pos: 'pron', note: null, glosses: { en: 'it' } },
    });
    assert.equal(computeLevelBlankPlan(v, 1, [], 'en').size, 0);
  });

  it('plans nothing rather than a name when a cue offers only names', () => {
    const v = withDict(video([filler, filler, ['Peppa', 'Pig'], filler]), {
      peppa: NAME_NOTE,
      pig: NAME_LEMMA,
    });
    assert.equal(computeLevelBlankPlan(v, 5, [], 'en').size, 0);
  });
});
