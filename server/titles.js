// What admins can choose for the titles and levels of a forum. Only known settings with allowed values are kept, never code,
// so that nothing in them can load or run anything in someone else's app.
import { FONTS } from '../client/js/look.js';
import { fail, int, str } from './http.js';

export const MAX_LEVELS = 5;
const FLAGS = ['bold', 'italic', 'underline', 'strike', 'caps'], TITLES = ['forum', 'topic', ...Array.from({ length: MAX_LEVELS }, (_, i) => String(i + 1))];
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
const color = (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fail(400, 'Unknown color.'));

/** How a title looks, or null when it looks like the rest of the app. */
export function cleanStyle(v) {
  if (v === null || v === undefined) return null;
  if (!isObject(v)) fail(400, 'Unknown style.');
  const style = {};
  if (v.font) style.font = FONTS.includes(v.font) ? v.font : fail(400, 'Unknown font.');
  if (v.size) style.size = int(v.size, 'Text size', 10, 60);
  if (v.spacing) style.spacing = int(v.spacing, 'Letter spacing', 0, 20);
  if (v.color) style.color = color(v.color);
  if (v.back) style.back = color(v.back);
  if (v.align) style.align = ['left', 'center', 'right'].includes(v.align) ? v.align : fail(400, 'Unknown style.');
  for (const k of FLAGS) if (typeof v[k] === 'boolean') style[k] = v[k];
  return Object.keys(style).length ? style : null;
}
/** A level or a kind of thing has a name for one and for several. null stands for the usual name, in each person's language. */
function cleanName(v) {
  if (v === null || v === undefined) return null;
  const one = str(v?.one, 'Name of a level', { min: 1, max: 30 });
  return { one, many: str(v.many ?? '', 'Name of a level', { max: 30 }) || one };
}
export function cleanSetup({ levels, words, styles }) {
  if (!Array.isArray(levels) || !levels.length || levels.length > MAX_LEVELS) fail(400, `A forum has 1 to ${MAX_LEVELS} levels above its topics.`);
  if (!isObject(styles) || !isObject(words)) fail(400, 'Unknown style.');
  return { levels: levels.map(cleanName), words: { topic: cleanName(words.topic), post: cleanName(words.post) }, styles: Object.fromEntries(TITLES.map((k) => [k, cleanStyle(styles[k])]).filter(([, v]) => v)) };
}
