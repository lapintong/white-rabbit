// Finds topics of the manual and settings from a few typed words, on the device. It forgives accents, capitals, small typos and words in another order.

/** Words that say nothing about the subject, in English and French. They only count when there is nothing else. */
const EMPTY = new Set(('a an the my your his her our their i you we they it is are am be do does did can could how what where when why which who to of in on at for from with and or not no me '
  + 'le la les l un une des du de d mon ma mes votre vos son sa ses notre nos leur leurs je j vous nous ils elles on il elle est sont suis etre fait faire peut puis peux comment que qu quoi quelqu quelque ou quand pourquoi quel quelle quels quelles a au aux en dans sur pour par avec et ne n pas se s me m ce c cette ces').split(' '));

/** One sign of the original for each sign of the plain text, so that a hit can be marked in the original. */
function fold(text) {
  let plain = '';
  const from = [];
  [...text].reduce((at, sign) => {
    for (const x of sign.toLowerCase().replace('œ', 'oe').replace('æ', 'ae').replace(/[’‘]/, "'").normalize('NFD').replace(/\p{M}/gu, '')) { plain += x; from.push(at); }
    return at + sign.length;
  }, 0);
  return { plain, from: [...from, text.length] };
}
const split = (plain) => plain.match(/[\p{L}\p{N}]+/gu) ?? [];
export const wordsOf = (q) => { const all = split(fold(q).plain), useful = all.filter((w) => !EMPTY.has(w)); return useful.length ? useful : all; };

/** Whether two words differ by at most `most` wrong, missing, extra or swapped letters. */
export function near(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return false;
  let before = null, last = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (before && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > most) return false;
    [before, last] = [last, row];
  }
  return last[b.length] <= most;
}
/** How well one typed word fits one word of a text, from 0 to 1. A plural or another ending still fits a little. */
function fits(typed, word) {
  if (typed === word) return 1;
  if (word.startsWith(typed)) return typed.length > 1 ? 0.85 : 0.3;
  if (typed.length > 3 && word.includes(typed)) return 0.5;
  if (typed.length > 4 && typed.startsWith(word) && word.length > 3) return 0.5;
  const most = typed.length >= 8 ? 2 : typed.length >= 4 ? 1 : 0;
  // The beginning of a longer word can hold the typo too, while the rest isn't typed yet.
  return most && (near(typed, word, most) || (word.length > typed.length && near(typed, word.slice(0, typed.length), 1))) ? 0.4 : 0;
}
const best = (typed, words) => words.reduce((most, w) => Math.max(most, fits(typed, w)), 0);
const WEIGHT = { title: 10, words: 7, about: 3, text: 2 }, kept = new WeakMap();
const ready = (x) => { if (!kept.has(x)) kept.set(x, Object.fromEntries(Object.keys(WEIGHT).map((k) => [k, [...new Set(split(fold(x[k] ?? '').plain))]]))); return kept.get(x); };

/** The entries that fit, the best first. An entry has a `title` and can have `words` (other names for it), `about` and `text`. */
export function search(entries, q, most = 6) {
  const typed = wordsOf(q);
  if (!typed.length) return [];
  const rated = entries.map((x, order) => {
    const at = ready(x), each = typed.map((w) => Math.max(...Object.entries(WEIGHT).map(([k, n]) => n * best(w, at[k]))));
    return { x, order, hits: each.filter(Boolean).length, score: each.reduce((a, b) => a + b, 0) };
  }).filter((r) => r.hits);
  // Every word has to be there. Only if nothing has them all, most of them will do.
  const full = rated.filter((r) => r.hits === typed.length), list = full.length ? full : rated.filter((r) => r.hits >= 2 && r.hits >= typed.length * 0.6);
  return list.sort((a, b) => b.hits - a.hits || b.score - a.score || a.order - b.order).slice(0, most).map((r) => r.x);
}
/** The text in pieces, as [words, whether they were searched for]. */
export function marked(text, q) {
  const { plain, from } = fold(text), typed = wordsOf(q), hits = [];
  for (const m of plain.matchAll(/[\p{L}\p{N}]+/gu)) {
    const w = typed.filter((t) => fits(t, m[0]) >= 0.4).sort((a, b) => b.length - a.length)[0];
    if (!w) continue;
    const inside = m[0].indexOf(w), start = m.index + Math.max(0, inside);
    hits.push([from[start], from[inside < 0 ? m.index + m[0].length : start + w.length]]);
  }
  const out = [];
  let at = 0;
  for (const [a, b] of hits) { if (a > at) out.push([text.slice(at, a), false]); out.push([text.slice(a, b), true]); at = b; }
  if (at < text.length) out.push([text.slice(at), false]);
  return out;
}
/** The sentence of a text that holds most of what was typed, or nothing if none does. */
export function sentence(text, q) {
  const typed = wordsOf(q), rate = (s) => { const words = split(fold(s).plain); return typed.filter((t) => best(t, words) > 0).length; };
  const [top] = (text.match(/[^.?!]+[.?!]*/g) ?? []).map((s) => [s.trim(), rate(s)]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
  return top?.[0];
}
