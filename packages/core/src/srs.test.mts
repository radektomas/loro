import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { computeBlankPlan, grade, gradeCopies, matchAnswer, normalizeAnswer } from './srs.ts';
import { learnStep } from './roadmap.ts';
import type { SavedWord } from './types.ts';

const NOW = 1_700_000_000_000;
const MIN = 60_000;

type W = { text: string; start: number; end: number };

function video(id: string, cues: string[][]) {
  return {
    id,
    cues: cues.map((words, ci) => ({
      start: ci,
      end: ci + 1,
      text: words.join(' '),
      translation: '',
      words: words.map(
        (text, wi): W => ({ text, start: ci + wi * 0.1, end: ci + wi * 0.1 + 0.4 })
      ),
    })),
  } as never;
}

/** A saved word that is due now and old enough to be blanked. */
function saved(text: string, videoId: string, over: Record<string, unknown> = {}) {
  return {
    text,
    translation: 'x',
    videoId,
    cueIndex: 0,
    state: 'learning',
    box: 1,
    dueAt: NOW - MIN,
    savedAt: NOW - 10 * MIN,
    correct: 0,
    incorrect: 0,
    lastReviewedAt: null,
    ...over,
  } as never;
}

describe('computeBlankPlan — cross-video review', () => {
  it('reviews a word in a video it was NOT saved from', () => {
    // The whole point: the feed never repeats a slide, so a word locked to
    // its origin video could never be reviewed at all.
    const plan = computeBlankPlan(
      video('vid-B', [['hola'], ['x'], ['vamos', 'ahora']]),
      [saved('vamos', 'vid-A')],
      NOW
    );
    assert.deepEqual([...plan.keys()], [2]);
    assert.equal(plan.get(2)!.text, 'vamos');
  });

  it('keeps the origin videoId so grading and /vocab stay attributed', () => {
    const plan = computeBlankPlan(
      video('vid-B', [['vamos'], ['x']]),
      [saved('vamos', 'vid-A')],
      NOW
    );
    assert.equal(plan.get(0)!.videoId, 'vid-A');
  });

  it('still reviews within the origin video', () => {
    const plan = computeBlankPlan(
      video('vid-A', [['hola'], ['vamos']]),
      [saved('vamos', 'vid-A')],
      NOW
    );
    assert.equal(plan.get(1)!.text, 'vamos');
  });

  it('matches ignoring case and accents', () => {
    const plan = computeBlankPlan(
      video('vid-B', [['¿Dónde!']]),
      [saved('donde', 'vid-A')],
      NOW
    );
    assert.equal(plan.size, 1);
  });

  it('does not blank a word the video never speaks', () => {
    const plan = computeBlankPlan(
      video('vid-B', [['hola'], ['adios']]),
      [saved('vamos', 'vid-A')],
      NOW
    );
    assert.equal(plan.size, 0);
  });
});

describe('computeBlankPlan — scheduling gates', () => {
  it('skips words that are not due yet', () => {
    const plan = computeBlankPlan(
      video('v', [['vamos']]),
      [saved('vamos', 'a', { dueAt: NOW + MIN })],
      NOW
    );
    assert.equal(plan.size, 0);
  });

  it('skips words saved less than a minute ago', () => {
    const plan = computeBlankPlan(
      video('v', [['vamos']]),
      [saved('vamos', 'a', { savedAt: NOW - 10 })],
      NOW
    );
    assert.equal(plan.size, 0);
  });

  it('skips words with no audible span — never heard, cannot be recalled', () => {
    const v = video('v', [['vamos']]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (v as any).cues[0].words[0].end = (v as any).cues[0].words[0].start;
    assert.equal(computeBlankPlan(v, [saved('vamos', 'a')], NOW).size, 0);
  });
});

describe('computeBlankPlan — pacing', () => {
  it('never blanks the same word twice in one video', () => {
    const plan = computeBlankPlan(
      video('v', [['x'], ['y'], ['vamos'], ['z'], ['vamos']]),
      [saved('vamos', 'a')],
      NOW
    );
    assert.equal(plan.size, 1);
  });

  it('allows at most one blank inside the first two cues', () => {
    const plan = computeBlankPlan(
      video('v', [['uno'], ['dos'], ['tres']]),
      [saved('uno', 'a'), saved('dos', 'a'), saved('tres', 'a')],
      NOW
    );
    assert.deepEqual([...plan.keys()], [0, 2]);
  });

  it('caps at five blanks per video', () => {
    const words = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8'];
    const plan = computeBlankPlan(
      video('v', [['pad'], ['pad'], ...words.map((w) => [w])]),
      words.map((w) => saved(w, 'a')),
      NOW
    );
    assert.equal(plan.size, 5);
  });

  it('prefers the lowest box when several due words share a cue', () => {
    const plan = computeBlankPlan(
      video('v', [['pad'], ['pad'], ['facil', 'dificil']]),
      [saved('facil', 'a', { box: 3 }), saved('dificil', 'a', { box: 0 })],
      NOW
    );
    assert.equal(plan.get(2)!.text, 'dificil');
  });

  it('picks the more urgent copy when a word was saved from two videos', () => {
    const plan = computeBlankPlan(
      video('v', [['vamos']]),
      [saved('vamos', 'a', { box: 4 }), saved('vamos', 'b', { box: 0 })],
      NOW
    );
    assert.equal(plan.size, 1);
    assert.equal(plan.get(0)!.videoId, 'b');
  });
});

describe('computeBlankPlan — the asked-for word', () => {
  const crowd = ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis'];
  /** Six due words ahead of the asked-for one, all more urgent (box 0). */
  const busy = () => [
    ...crowd.map((w) => saved(w, 'a', { box: 0 })),
    saved('perro', 'a'),
  ];
  const clip = () =>
    video('v', [...crowd.map((w) => [w]), ['perro'], ['siete']]);

  it('places it first and blanks nothing before it', () => {
    const plan = computeBlankPlan(clip(), busy(), NOW, { first: 'perro' });
    assert.equal(Math.min(...plan.keys()), 6);
    assert.equal(plan.get(6)!.text, 'perro');
  });

  it('is exempt from the five-blank cap that would have dropped it', () => {
    // Without `first`, six more urgent words fill the plan and 'perro' — the
    // word the user asked for — is spoken on screen and never asked.
    const without = computeBlankPlan(clip(), busy(), NOW);
    assert.equal([...without.values()].some((w) => w.text === 'perro'), false);
  });

  it('still blanks what comes AFTER it, so the feed carries on', () => {
    const plan = computeBlankPlan(
      clip(),
      [...busy(), saved('siete', 'a')],
      NOW,
      { first: 'perro' }
    );
    assert.deepEqual([...plan.keys()], [6, 7]);
  });

  it('waives the one-minute grace but not due-ness', () => {
    const fresh = saved('perro', 'a', { savedAt: NOW - 10_000 });
    const clipB = video('v', [['perro']]);
    assert.equal(
      computeBlankPlan(clipB, [fresh], NOW, { first: 'perro' }).get(0)!.text,
      'perro'
    );
    const later = saved('perro', 'a', { dueAt: NOW + 60 * MIN });
    assert.equal(
      computeBlankPlan(clipB, [later], NOW, { first: 'perro' }).size,
      0
    );
  });

  it('is ignored by a video that never says it', () => {
    const plan = computeBlankPlan(
      video('v', [['hola'], ['vamos']]),
      [saved('vamos', 'a'), saved('perro', 'a')],
      NOW,
      { first: 'perro' }
    );
    assert.deepEqual([...plan.keys()], [1]);
  });
});

describe('normalizeAnswer / grade', () => {
  it('compares accents and punctuation loosely', () => {
    assert.equal(normalizeAnswer('¡Están!'), normalizeAnswer('estan'));
  });

  it('promotes on correct and resets to box 0 on wrong', () => {
    assert.equal(grade(saved('x', 'a', { box: 2 }), true, NOW).box, 3);
    const wrong = grade(saved('x', 'a', { box: 4 }), false, NOW);
    assert.equal(wrong.box, 0);
    assert.equal(wrong.state, 'lapsed');
  });
});

describe('matchAnswer — near-miss tier', () => {
  it('exact after normalisation is correct, including accent folds', () => {
    assert.equal(matchAnswer('estan', '¡Están!'), 'correct');
    assert.equal(matchAnswer('se', 'sé'), 'correct');
  });

  it('one edit on a 4-7 letter word is almost', () => {
    assert.equal(matchAnswer('pero', 'perro'), 'almost');
    assert.equal(matchAnswer('casa', 'cosa'), 'almost');
    assert.equal(matchAnswer('estas', 'estan'), 'almost');
  });

  it('short words never get the almost tier', () => {
    assert.equal(matchAnswer('el', 'es'), 'wrong');
    assert.equal(matchAnswer('tu', 'te'), 'wrong');
  });

  it('two edits need a word of 8+ letters', () => {
    assert.equal(matchAnswer('nesecito', 'necesito'), 'almost'); // transposition = 2 edits
    assert.equal(matchAnswer('entocnes', 'entonces'), 'almost');
    assert.equal(matchAnswer('trabajo', 'trabaja'), 'almost'); // L=7, distance 1
    assert.equal(matchAnswer('trabajo', 'trabesa'), 'wrong'); // L=7, distance 2
  });

  it('empty or unrecognisable input is wrong', () => {
    assert.equal(matchAnswer('', 'perro'), 'wrong');
    assert.equal(matchAnswer('¡¡!!', 'perro'), 'wrong');
    assert.equal(matchAnswer('zzzzz', 'perro'), 'wrong');
  });
});

describe('computeBlankPlan — long videos', () => {
  it('raises the cap by length and keeps recall blanks apart in time', () => {
    // 200 one-second cues; eight due words, one every twenty cues.
    const cues: string[][] = Array.from({ length: 200 }, () => ['x']);
    const words = ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho'];
    words.forEach((w, i) => { cues[5 + i * 20] = [w]; });
    const plan = computeBlankPlan(video('long', cues), words.map((w) => saved(w, 'vid-A')), NOW);
    assert.equal(plan.size, 6); // max(5, floor(200 / 30))
    const at = [...plan.keys()].sort((a, b) => a - b);
    for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 12);
  });
});

describe('gradeCopies — one word saved from several videos', () => {
  const DAY = 86_400_000;
  const fresh = (videoId: string, over = {}) =>
    saved('playa', videoId, { box: 0, state: 'new', learnedAt: null, ...over }) as SavedWord;
  const apply = (words: SavedWord[], target: SavedWord, right: boolean, now: number) => {
    const changed = gradeCopies(words, target, right, now);
    return words.map((w, i) => changed.get(i) ?? w);
  };

  it('three right answers learn the word, however many copies there are', () => {
    for (const copies of [1, 2, 3]) {
      let words = Array.from({ length: copies }, (_, i) => fresh(`v${i}`));
      const steps = [];
      for (let i = 1; i <= 3; i++) {
        words = apply(words, words[0], true, NOW + i * 100 * DAY);
        steps.push(learnStep('playa', words));
      }
      assert.deepEqual(steps, [1, 2, 'learned'], `${copies} copies`);
    }
  });
  it('a copy further along keeps its own step, other words are not touched', () => {
    const words = [fresh('a'), fresh('b', { box: 2, state: 'learning' }), saved('casa', 'a') as SavedWord];
    const changed = gradeCopies(words, words[0], true, NOW);
    assert.deepEqual([...changed.keys()], [0]);
  });
  it('a miss stays on the copy that was asked', () => {
    const words = [fresh('a', { box: 1, state: 'learning' }), fresh('b', { box: 1, state: 'learning' })];
    const next = apply(words, words[0], false, NOW);
    assert.equal(next[0].state, 'lapsed');
    assert.equal(next[1], words[1]);
    assert.equal(learnStep('playa', next), 0);
  });
  it('an early answer is practice and moves no copy', () => {
    const words = [fresh('a', { box: 1, state: 'learning', lastReviewedAt: NOW - MIN }), fresh('b')];
    const next = apply(words, words[0], true, NOW);
    assert.equal(next[0].box, 1);
    assert.equal(next[1], words[1]);
  });
});

describe('computeBlankPlan — a long video asks all the way through', () => {
  const long = (cues: string[][]) => {
    const v = video('long', cues) as unknown as { cues: { start: number; end: number; words: W[] }[] };
    v.cues.forEach((c, i) => {
      c.start = i * 10;
      c.end = i * 10 + 9;
      c.words.forEach((w, n) => Object.assign(w, { start: i * 10 + n, end: i * 10 + n + 0.5 }));
    });
    return v as never;
  };
  const everyday = ['que', 'para', 'muy', 'todo', 'como'];

  it('words said in every line are spread out, not spent at the start', () => {
    const plan = computeBlankPlan(long(Array(30).fill(everyday)), everyday.map((w) => saved(w, 'x')), NOW);
    const at = [...plan.keys()].sort((a, b) => a - b).map((c) => c * 10);
    assert.equal(at.length, 5);
    assert.ok(at[4] >= 200, `last blank at ${at[4]}s of 300s`);
    assert.equal(new Set([...plan.values()].map((w) => w.text)).size, 5);
  });
  it('a word said only once is still asked, wherever it is', () => {
    const cues = Array(30).fill(['x']);
    cues[1] = ['faro'];
    cues[3] = ['barco'];
    const plan = computeBlankPlan(long(cues), [saved('faro', 'x'), saved('barco', 'x')], NOW);
    assert.deepEqual([...plan.keys()].sort((a, b) => a - b), [1, 3]);
  });
  it('the word asked for by name still comes first', () => {
    const plan = computeBlankPlan(long(Array(30).fill(everyday)), everyday.map((w) => saved(w, 'x')), NOW, { first: 'muy' });
    assert.equal(plan.get(0)!.text, 'muy');
    assert.equal(Math.min(...plan.keys()), 0);
  });
});
