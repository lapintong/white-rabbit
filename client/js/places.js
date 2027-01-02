// Where the pictures of a forum post stand in its text. The place, the side and the width are sealed inside the post, next to the
// text, which stays ordinary text. So older apps show the same post with its pictures below.
// While a text is worked on, each picture is one letter in it that nobody can type, \uE000 for the first.

const FIRST = 0xe000, MOST = 10;
export const SIDES = ['left', 'center', 'right'], SMALLEST = 10;
const ANY = /[\uE000-\uE0FF]/g, SPOTS = '[\uE000-\uE009]';
export const spot = (i) => String.fromCharCode(FIRST + i);
export const spotIn = (letter) => letter.charCodeAt(0) - FIRST;
export const hasSpot = new RegExp(SPOTS), atSpots = new RegExp(`(${SPOTS})`);
export const withoutSpots = (text) => text.replace(ANY, '');

/** Puts the spots into a plain text. */
export function addSpots(text, places) {
  let out = '', last = 0;
  places.map((p, i) => [Math.min(p.at, text.length), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).forEach(([at, i]) => { out += text.slice(last, at) + spot(i); last = at; });
  return out + text.slice(last);
}
/** Takes the spots out again: the plain text, and for each spot where it stood. */
export function takeSpots(text) {
  const at = {};
  let plain = '';
  for (const letter of text.trim()) if (hasSpot.test(letter)) at[spotIn(letter)] = plain.length; else plain += letter;
  return plain.trim() ? { text: plain.trimEnd(), at } : { text: '', at: Object.fromEntries(Object.keys(at).map((k) => [k, 0])) };
}

/** A post comes from another person's app, so only places that make sense are kept: one for each picture that the post really has. */
export function cleanPlaces(list, files, text, isPicture) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.slice(0, MOST).filter((p) => {
    const ok = p && !seen.has(p.file) && files.some((f) => f.id === p.file && isPicture(f)) && Number.isInteger(p.at) && p.at >= 0 && p.at <= text.length && SIDES.includes(p.side) && Number.isInteger(p.width) && p.width >= SMALLEST && p.width <= 100;
    if (ok) seen.add(p.file);
    return ok;
  }).map(({ file, at, side, width }) => ({ file, at, side, width }));
}

const WHOLE = /```[\s\S]+?```|`[^`]+`|\|\|[\s\S]+?\|\||\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<]+|<[@#:][^>\n]*>|@[\w.\uE000-\uE009]+|:[\w\uE000-\uE009]+:/g;
/** Moves spots out of places where they would break the formatting: behind code, links and names, in front of marks, and after the sign that starts a list or a quote. */
export function settle(text) {
  const spots = new RegExp(SPOTS, 'g'), start = new RegExp(`^(${SPOTS}+)((?:> ?|[-*] +|#{1,3} +|\\d{1,4}[.)] +)+)`, 'gm'), marks = new RegExp(`([*_~|\`]+)(${SPOTS}+)(?=[*_~|\`])`, 'g');
  return text.replace(WHOLE, (all) => { const inside = all.match(spots); return inside ? all.replace(spots, '') + inside.join('') : all; }).replace(marks, '$2$1').replace(start, '$2$1');
}
