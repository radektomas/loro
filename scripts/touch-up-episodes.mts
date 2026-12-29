/**
 * The hand work on imported episodes, kept as data so it survives a second
 * import: where each episode is cut, lines and meanings put right, and the names
 * that must never be asked as a word. Free. Run after ingest-episodes:
 *   node scripts/touch-up-episodes.mts scripts/config/bluey-touchups.json
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

type TouchUps = {
  parts: Record<string, { end: number; next?: string }[]>;
  translations: Record<string, Record<string, string>>;
  /** Lines re-cut or re-punctuated: the same words, keeping their times. */
  lines?: Record<string, { from: string[]; to: [es: string, en: string][] }[]>;
  /** [word, start, end]: a time the import smeared across a silence. */
  wordTimes?: Record<string, [string, number, number][]>;
  /** Words the import left without a meaning. */
  words?: Record<string, Entry['dictionary']>;
  /** Meanings put right: the import lets a sentence's "no" leak into its verb. */
  glosses: Record<string, Record<string, string>>;
  names: string[];
  namesIn: Record<string, string[]>;
};
type Entry = {
  id: string;
  title: string;
  cues: { start: number; end: number; words: { text: string; start: number; end: number }[]; translations: Record<string, string> }[];
  dictionary: Record<string, { note?: string | null; glosses: Record<string, string> }>;
  parts?: { end: number; next?: string }[];
};

const textOf = (c: Entry['cues'][number]) => c.words.map((w) => w.text).join(' ');
const FILE = 'data/collections.json';
const fixes = JSON.parse(readFileSync(process.argv[2], 'utf8')) as TouchUps;
const entries = JSON.parse(readFileSync(FILE, 'utf8')) as Entry[];
for (const [id, parts] of Object.entries(fixes.parts)) {
  const entry = entries.find((e) => e.id === id);
  if (!entry) {
    console.log(`${id}: not imported yet`);
    continue;
  }
  entry.parts = parts;
  for (const [text, start, end] of fixes.wordTimes?.[id] ?? []) {
    const hit = entry.cues.flatMap((c) => c.words).find((w) => w.text === text && w.start <= end && w.end >= start);
    if (hit) Object.assign(hit, { start, end });
  }
  for (const { from, to } of fixes.lines?.[id] ?? []) {
    // A second run finds the line already as it should be.
    if (to.every(([es]) => entry.cues.some((c) => textOf(c) === es))) continue;
    const at = entry.cues.findIndex((_, i) => from.every((es, k) => entry.cues[i + k] && textOf(entry.cues[i + k]) === es));
    if (at < 0) throw new Error(`${id}: no lines "${from.join(' / ')}"`);
    const words = entry.cues.slice(at, at + from.length).flatMap((c) => c.words);
    const cues = to.map(([es, en]) => {
      const own = es.split(' ').map((text) => ({ ...words.shift()!, text }));
      return { start: own[0].start, end: own[own.length - 1].end, words: own, translations: { en } };
    });
    if (words.length || cues.some((c) => !(c.end > c.start))) throw new Error(`${id}: "${from.join(' / ')}" has other words`);
    entry.cues.splice(at, from.length, ...cues);
  }
  Object.assign(entry.dictionary, fixes.words?.[id] ?? {});
  for (const [es, en] of Object.entries(fixes.translations[id] ?? {})) {
    const cues = entry.cues.filter((c) => textOf(c) === es);
    if (!cues.length) throw new Error(`${id}: no line "${es}"`);
    for (const c of cues) c.translations.en = en;
  }
  for (const [word, en] of Object.entries(fixes.glosses[id] ?? {})) {
    if (!entry.dictionary[word]) throw new Error(`${id}: no word "${word}"`);
    entry.dictionary[word].glosses.en = en;
  }
  for (const name of [...fixes.names, ...(fixes.namesIn[id] ?? [])]) {
    if (entry.dictionary[name]) entry.dictionary[name].note = 'proper noun';
  }
  console.log(`${id}: ${entry.title}, ${parts.length} parts`);
}
writeFileSync(`${FILE}.tmp`, JSON.stringify(entries, null, 2) + '\n');
renameSync(`${FILE}.tmp`, FILE);
