/**
 * The walkthrough's steps and how a stored one resumes. Its own file, with no
 * imports, so node can test it (scripts/tour-steps.test.mts).
 */
export type TourStep = 'off' | 'blank' | 'save' | 'words' | 'wordsHere' | 'wordsTrain' | 'back' | 'done';

const STEPS: readonly string[] = ['off', 'blank', 'save', 'words', 'wordsHere', 'wordsTrain', 'back', 'done'];

export function resumeStep(raw: string | null): TourStep {
  // The Words overlay needs the tab opened to measure what it points at.
  // 'map' is the beat this app had until 2026-12-27.
  if (raw === 'wordsHere' || raw === 'wordsTrain' || raw === 'map') return 'words';
  // The landing lived in memory; the word is due and returns on its own.
  if (raw === 'back') return 'done';
  return raw !== null && STEPS.includes(raw) ? (raw as TourStep) : 'off';
}
