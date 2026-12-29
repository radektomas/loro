import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeSurface } from '../../packages/core/src/dictionary.ts';
import { requireEnv } from './env.mts';
import { assertAffordable, charge } from './openaiCost.mts';
import type { CueOut } from './json3ToCues.mts';

/**
 * Translation + per-word glossing for caption-derived transcripts.
 *
 * The prompts are VERBATIM from transcribe.py (translate_cues/gloss_words) —
 * the same model produces the same shapes for both pipelines, and the
 * dictionary keys go through the SAME normalizer the app looks words up with:
 * normalizeSurface() is imported from lib/dictionary.ts rather than ported,
 * so the two can never drift.
 *
 * Text-only: no audio is ever involved. This is what replaces the Whisper
 * step for embeds.
 */

const ALL_LANGS: Record<string, string> = {
  en: 'English',
  cs: 'Czech',
  de: 'German',
  fr: 'French',
};
let TARGET_LANGS: Record<string, string> = ALL_LANGS;

/**
 * Ask for fewer languages. The show shelves are iPhone-only and that app only
 * ever shows English, while the other three are most of every paid reply
 * (2026-12-28). A language left out is absent, never '', so the app's
 * `translations[language] ?? translations.en` still lands on English.
 */
export function setTargetLangs(codes: readonly string[]): void {
  const picked = codes.filter((c) => c in ALL_LANGS);
  if (picked.length !== codes.length || !picked.includes('en')) {
    throw new Error(`languages must include en and be among ${Object.keys(ALL_LANGS).join(', ')}`);
  }
  TARGET_LANGS = Object.fromEntries(picked.map((c) => [c, ALL_LANGS[c]]));
}

/** The worked example in the gloss prompt. */
const GIRLFRIEND: Record<string, string> = { en: 'girlfriend', cs: 'přítelkyně', de: 'Freundin', fr: 'copine' };

const OPENAI_MODEL = 'gpt-4o';

/**
 * LONG EPISODES GO IN PIECES (2026-12-28). A reply is capped at 16k tokens,
 * and a 25-minute Caso Cerrado asked for in one call came back cut off
 * mid-string: paid for, unusable. Anything that fits one piece is asked
 * exactly as before.
 */
export const TRANSLATE_CHUNK_CUES = 110;
/** Past that, pieces this small: ~100 lines mostly came back with lines
 * missing and were paid for twice, ~50 sometimes, 24 never. */
const TRANSLATE_PIECE_CUES = 30;
export const GLOSS_CHUNK_WORDS = 160;
const PARALLEL = 4;
/**
 * The most one answer may write. The longest good answer so far is 22 KB, about
 * 8,000 tokens. Without a cap one answer that never stopped cost $0.26
 * (2026-12-28), more than two whole episodes.
 */
const MAX_ANSWER_TOKENS = 12_000;
/** Halve all the way down: one line on its own cannot be merged or shifted. */
const MIN_SPLIT_CUES = 1;

/** Run `fn` over the items, PARALLEL at a time, results in order. */
export async function inParallel<T, R>(items: readonly T[], fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    })
  );
  return out;
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const n = Math.ceil(items.length / size);
  // Even pieces, so the last one is never three lonely lines without context.
  return Array.from({ length: n }, (_, i) =>
    items.slice(Math.floor((items.length * i) / n), Math.floor((items.length * (i + 1)) / n))
  );
}

/** Where answers are kept, so a run that dies half way is not paid for twice. */
let cacheDir: string | null = null;
export function setChatCache(dir: string | null): void {
  cacheDir = dir;
  if (dir) mkdirSync(dir, { recursive: true });
}

/**
 * One JSON-mode chat call, metered. Exported (2026-09-21) so the episode
 * repair pass (repairWords.mts) shares the same transport and the same
 * dollar meter instead of growing a second fetch — every OpenAI call in the
 * scripts must go through charge(), or the --budget-usd ceiling is a lie.
 */
export async function chatJson(
  prompt: string,
  model: string = OPENAI_MODEL,
  opts: { fresh?: boolean } = {}
): Promise<Record<string, unknown>> {
  const cached = cacheDir
    ? path.join(cacheDir, createHash('sha256').update(model + '\n' + prompt).digest('hex').slice(0, 24) + '.json')
    : null;
  if (cached && !opts.fresh && existsSync(cached)) {
    return JSON.parse(readFileSync(cached, 'utf8')) as Record<string, unknown>;
  }
  assertAffordable();
  const key = requireEnv('OPENAI_API_KEY');
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
      max_tokens: MAX_ANSWER_TOKENS,
    }),
  });
  if (!res.ok) {
    throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: string }; finish_reason?: string }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  // Metered so a run can be given a hard dollar ceiling. This is the expensive
  // half of the pipeline by a wide margin — the gloss emits one four-language
  // dictionary entry per unique word.
  charge(model, data.usage);
  if (data.choices?.[0]?.finish_reason === 'length') {
    throw new Error(`the answer ran past ${MAX_ANSWER_TOKENS} tokens and was cut off`);
  }
  let text = (data.choices?.[0]?.message?.content ?? '').trim();
  // Belt-and-braces fence stripping, same as transcribe.py.
  text = text.replace(/^```(?:json)?|```$/gm, '').trim();
  const parsed = JSON.parse(text) as Record<string, unknown>;
  if (cached) writeFileSync(cached, text);
  return parsed;
}

const langsList = (): string =>
  Object.entries(TARGET_LANGS)
    .map(([k, v]) => `"${k}" (${v})`)
    .join(', ');

/** Fill cue.translations in place (mirrors transcribe.py translate_cues). */
export async function translateCues(
  cues: CueOut[],
  videoName: string
): Promise<void> {
  if (cues.length === 0) return;
  if (cues.length > TRANSLATE_CHUNK_CUES) {
    await inParallel(chunk(cues, TRANSLATE_PIECE_CUES), (piece) => translateCues(piece, videoName));
    return;
  }
  const lines = cues.map((c, i) => ({
    i,
    es: c.words.map((w) => w.text).join(' '),
  }));

  const prompt = `These are consecutive subtitle lines from one short Spanish video ("${videoName}"). Read them together as a single continuous piece of speech — the context matters for getting each line right.

Translate every line into: ${langsList()}.

Rules:
- Translate meaning, not words. This is casual spoken Spanish; make the translations sound like natural spoken language in the target language, not like a dictionary.
- Keep each translation roughly as short as the Spanish. These render as one line under a video on a phone.
- Preserve register: if the Spanish is slangy or blunt, the translation is slangy or blunt.
- Translate every line, including fragments.

Input:
${JSON.stringify(lines, null, 1)}

Respond with ONLY a JSON object, no preamble, no markdown fences. One object per input line, in the same order:
{"lines": [{"i": 0, ${Object.keys(TARGET_LANGS).map((l) => `"${l}": "..."`).join(', ')}}]}`;

  // The model numbers its own rows. When it merges or skips a line, every
  // row after it lands under the wrong cue and the video ends up with
  // confidently wrong subtitles for the rest of its length (seen on a Peppa
  // episode: two lines merged at cue 13, cues 14..61 shifted, the last one
  // empty). Verify the index set; retry once; then fail the video rather
  // than write shifted translations.
  let byIndex = new Map<number, Record<string, unknown>>();
  for (let attempt = 1; ; attempt++) {
    const parsed = await chatJson(prompt, OPENAI_MODEL, { fresh: attempt > 1 });
    const rows = (parsed.lines ?? []) as Record<string, unknown>[];
    byIndex = new Map(rows.map((row) => [Number(row.i), row]));
    const missing = lines.filter((l) => !byIndex.has(l.i)).map((l) => l.i);
    if (missing.length === 0 && byIndex.size === lines.length) break;
    const problem =
      `translateCues("${videoName}"): model returned ${rows.length} rows for ` +
      `${lines.length} cues` +
      (missing.length ? ` (missing i=${missing.slice(0, 5).join(',')})` : '');
    // Asking the same long list again tends to lose lines again (three
    // Caso Cerrado pieces in a row, 2026-12-28). Half the list does not.
    if (cues.length > MIN_SPLIT_CUES) {
      console.warn(`   ~ ${rows.length} rows for ${lines.length} cues — asking in two halves`);
      const mid = Math.ceil(cues.length / 2);
      await translateCues(cues.slice(0, mid), videoName);
      await translateCues(cues.slice(mid), videoName);
      return;
    }
    if (attempt === 2) throw new Error(problem);
    console.warn(`   ~ ${problem} — retrying once`);
  }
  cues.forEach((cue, i) => {
    const row = byIndex.get(i) ?? {};
    cue.translations = Object.fromEntries(
      Object.keys(TARGET_LANGS).map((lang) => [
        lang,
        typeof row[lang] === 'string' ? (row[lang] as string) : '',
      ])
    );
  });
}

export type GlossOut = {
  lemma: string;
  pos: string;
  note: string | null;
  glosses: Record<string, string>;
};

/** Build the per-word dictionary (mirrors transcribe.py gloss_words). */
export async function glossWords(
  cues: readonly CueOut[],
  videoName: string
): Promise<Record<string, GlossOut>> {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const c of cues) {
    for (const w of c.words) {
      const n = normalizeSurface(w.text);
      if (n && !seen.has(n)) {
        seen.add(n);
        unique.push(n);
      }
    }
  }
  if (unique.length === 0) return {};
  if (unique.length > GLOSS_CHUNK_WORDS) return glossInPieces(cues, unique, videoName);
  return glossList(cues, unique, videoName);
}

/**
 * The long-episode half: each piece asks for the words that FIRST appear in
 * its lines, with those lines as the context.
 */
async function glossInPieces(
  cues: readonly CueOut[],
  unique: readonly string[],
  videoName: string
): Promise<Record<string, GlossOut>> {
  const pieces = await inParallel(chunk(unique, GLOSS_CHUNK_WORDS), async (words) => {
    const left = new Set(words);
    const lines = cues.filter((c) => {
      let hit = false;
      for (const w of c.words) if (left.delete(normalizeSurface(w.text))) hit = true;
      return hit;
    });
    return glossList(lines, words, videoName);
  });
  return Object.assign({}, ...pieces) as Record<string, GlossOut>;
}

async function glossList(
  cues: readonly CueOut[],
  unique: readonly string[],
  videoName: string
): Promise<Record<string, GlossOut>> {
  const contextLines = cues.map((c) => ({
    es: c.words.map((w) => w.text).join(' '),
    en: c.translations.en ?? '',
  }));

  const prompt = `These are the subtitle lines of one short Spanish video ("${videoName}"), with English translations for context:

${JSON.stringify(contextLines, null, 1)}

Produce a dictionary entry for EVERY word in this list (these are the normalised words of those lines):
${JSON.stringify(unique)}

For each word return an object with:
- "w": the word exactly as it appears in the list above
- "lemma": its dictionary form ("es" -> "ser", "novia" -> "novia")
- "pos": one of: noun, verb, adj, adv, prep, pron, conj, det, phrase, other
- one SHORT gloss per language — ${langsList()} — translating THIS EXACT FORM of THIS word alone, 1-3 words. A translation, not a definition. Keep the form visible: tense, mood and person ("sería" -> "would be", "pueden" -> "they can", "llegaron" -> "they arrived"). Pick the meaning that fits these sentences ("como" is "like" or "I eat"), but NEVER translate the words around it: "o sea" does not make "sea" mean "I mean", "hace dos años" does not make "hace" mean "ago".
- If in these lines the word only appears as a piece of a fixed expression that cannot be understood word by word (o sea, por favor, a veces, de repente, tal vez, darse cuenta), set "pos" to "phrase" and put the expression in "note".
- "note": max 8 words, ONLY when genuinely useful (irregular verb, false friend, gendered form, common idiom). Otherwise null.

Gloss every single word, including function words — a beginner needs "de" and "que" as much as any noun. Do not skip any word from the list.

Respond with ONLY a JSON object, no preamble, no markdown fences:
{"words": [{"w": "novia", "lemma": "novia", "pos": "noun", ${Object.keys(TARGET_LANGS).map((l) => `"${l}": "${GIRLFRIEND[l]}"`).join(', ')}, "note": null}]}`;

  const parsed = await chatJson(prompt);
  const rows = (parsed.words ?? []) as Record<string, unknown>[];
  const dictionary: Record<string, GlossOut> = {};
  for (const row of rows) {
    const key = normalizeSurface(String(row.w ?? ''));
    if (!key) continue;
    dictionary[key] = {
      lemma: typeof row.lemma === 'string' && row.lemma ? row.lemma : key,
      pos: typeof row.pos === 'string' && row.pos ? row.pos : 'other',
      note: typeof row.note === 'string' && row.note ? row.note : null,
      glosses: Object.fromEntries(
        Object.keys(TARGET_LANGS).map((lang) => [
          lang,
          typeof row[lang] === 'string' ? (row[lang] as string) : '',
        ])
      ),
    };
  }
  const missing = unique.filter((w) => !(w in dictionary));
  if (missing.length > 0) {
    console.warn(
      `  ! ${missing.length} word(s) missing from gloss response: ${missing.slice(0, 8).join(', ')}`
    );
  }
  return dictionary;
}
