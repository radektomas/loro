import type { CueWord } from './json3ToCues.mts';

const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Swap a misspelt name, keeping the punctuation around it. */
export function fixNames(words: readonly CueWord[], names: Record<string, string>): CueWord[] {
  return words.map((w) => {
    const [, before, core, after] = /^([^\p{L}]*)(.*?)([^\p{L}]*)$/u.exec(w.text)!;
    const name = names[core.toLowerCase()];
    // "Urra" → "Hurra": a sentence start stays one.
    const right = name && /^\p{Lu}/u.test(core) ? name[0].toUpperCase() + name.slice(1) : name;
    return right ? { ...w, text: before + right + after } : w;
  });
}

/**
 * Replace a misheard phrase with what was said, wherever it occurs. The new
 * words share the old ones' time by length, or keep each word's own time when
 * the count is the same (a phrase can span a long silence); an empty phrase
 * drops them. A
 * phrase that is not there is an error: the captions changed under the fix.
 */
export function fixPhrases(words: readonly CueWord[], fixes: readonly (readonly [string, string])[]): CueWord[] {
  let out = [...words];
  for (const [heard, right] of fixes) {
    const from = heard.split(' ').map(bare);
    const to = right.split(' ').filter(Boolean);
    let found = 0;
    for (let i = 0; i + from.length <= out.length; i++) {
      if (!from.every((f, k) => bare(out[i + k].text) === f)) continue;
      const start = out[i].start;
      const span = out[i + from.length - 1].end - start;
      const total = to.reduce((n, t) => n + t.length, 0);
      let done = 0;
      const put = to.map((text, k) => {
        if (to.length === from.length) return { ...out[i + k], text };
        const a = start + (span * done) / total;
        done += text.length;
        return { text, start: a, end: start + (span * done) / total };
      });
      out = [...out.slice(0, i), ...put, ...out.slice(i + from.length)];
      i += put.length - 1;
      found++;
    }
    if (!found) throw new Error(`caption fix not found: "${heard}"`);
  }
  return out;
}
