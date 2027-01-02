// How the app looks for one person. A template is a small set of colors and choices, never code: everything that
// comes from outside goes through cleanLook, so a shared template can't load anything or run anything.
// It stays on the device. The server never learns it.
import { tr } from './i18n.js';

const template = (id, name, about, light, dark, more) => ({
  id, name, about, light: { ground: light[0], panel: light[1], accent: light[2] }, dark: { ground: dark[0], panel: dark[1], accent: dark[2] },
  font: 'Figtree', round: 22, size: 15, layout: 'float', messages: 'bubbles', avatars: 'circle', spacing: 'roomy', background: 'plain', faces: 'rabbits', banner: 'hills', ...more,
});
const GAME = { group: 'games' }, TITLE = { group: 'titles' }; // titles: made after real games, with our own drawings only
/** The first one is what everybody starts with, and app.css holds its colors. */
export const TEMPLATES = [
  template('classic', 'Classic', 'The original look', ['#fbfdfc', '#e6eeeb', '#f2b134'], ['#172927', '#11201f', '#f2b134'], { font: 'Onest', round: 8, layout: 'flat', messages: 'lines', avatars: 'soft', faces: 'letters', banner: 'off' }),
  template('wonder', 'Wonder', 'Pink and red', ['#ffc9d4', '#ffffff', '#d91e4a'], ['#2c1025', '#421f38', '#ff8099'], { background: 'rabbits' }),
  template('lagoon', 'Lagoon', 'Cool water, coral', ['#a5e0e6', '#ffffff', '#ff6b4a'], ['#06303a', '#0e4753', '#ff8f73'], { font: 'Rubik', round: 15, avatars: 'soft', background: 'waves' }),
  template('citrus', 'Citrus', 'Sunny, very round', ['#ffd94f', '#fffdf3', '#1d6b43'], ['#2b2507', '#40380f', '#ffd94f'], { font: 'Nunito', round: 30, background: 'dots' }),
  template('ink', 'Ink', 'Plain and compact', ['#ffffff', '#f3f3f1', '#111111'], ['#000000', '#171717', '#ffffff'], { font: 'Onest', round: 4, size: 14, layout: 'flat', messages: 'lines', avatars: 'square', spacing: 'compact', faces: 'letters', banner: 'off' }),
  template('old-school', 'Old School', 'Inspired by TeamSpeak 2', ['#3a6ea5', '#ffffff', '#1f4e9c'], ['#0d1622', '#1d232b', '#6ea8e6'], { font: 'Tahoma', round: 0, size: 14, layout: 'retro', messages: 'lines', avatars: 'square', spacing: 'compact', faces: 'letters', banner: 'off' }),
  template('lucky', 'Lucky', 'Marshmallows by the campfire', ['#e8b27a', '#fff6e6', '#b5431a'], ['#101626', '#20283c', '#ff9a3c'], { font: 'Shantell Sans', round: 18, background: 'hedgehogs', banner: 'campfire' }),
  template('zeltragh', 'Lucky-extra', 'Minarets in green', ['#9cc9ae', '#fbfaf0', '#0b6b3f'], ['#062117', '#0e3526', '#58cf8e'], { font: 'Figtree', round: 14, background: 'girih', banner: 'minarets' }),
  template('tibz', 'Tibz', 'Old van, red candles', ['#8fc1b5', '#fdf3dc', '#b3261e'], ['#2a1414', '#3d1f1c', '#ff6a55'], { font: 'Nunito', round: 24, background: 'daisies', banner: 'van' }),
  template('zeltragh-town', 'Zeltragh', 'Paper town in the snow', ['#79c4c1', '#fff7e6', '#b81d24'], ['#2a1911', '#40291d', '#ffd23f'], { font: 'Shantell Sans', round: 10, avatars: 'soft', background: 'pines', banner: 'papertown' }),
  template('rupture', 'Rupture', 'Fishing with pride', ['#f6b3cb', '#fffaf7', '#7a2a91'], ['#1b1440', '#2b2058', '#ff8ac4'], { font: 'Rubik', round: 20, background: 'lures', banner: 'rainbow' }),
  template('hellfire', 'Hellfire', 'Inspired by Diablo IV', ['#b8a68e', '#efe6d6', '#8e1414'], ['#0d0909', '#1c1413', '#c8322b'], { ...TITLE, font: 'Texturina', round: 3, avatars: 'square', background: 'flames', banner: 'crypt' }),
  template('deep-space', 'Deep Space', 'Inspired by Elite Dangerous', ['#cfc8c0', '#f8f5f1', '#b84700'], ['#060505', '#15110e', '#ff7a1a'], { ...TITLE, font: 'Oxanium', round: 4, messages: 'lines', avatars: 'square', background: 'scanner', banner: 'cockpit' }),
  template('flight-deck', 'Flight Deck', 'Inspired by DCS World', ['#a9b9c4', '#eef2f3', '#2c5f36'], ['#1d2424', '#2a3333', '#67e07a'], { ...TITLE, font: 'Sofia Sans Condensed', round: 4, size: 17, messages: 'lines', avatars: 'soft', background: 'ladder', banner: 'jets' }),
  template('neon-coast', 'Neon Coast', 'Inspired by Grand Theft Auto VI', ['#ffb7a1', '#fff5f3', '#c2187a'], ['#24103f', '#371a5c', '#ff6fb5'], { ...TITLE, font: 'Rubik', round: 18, background: 'palms', banner: 'beach' }),
  template('frontline', 'Frontline', 'Inspired by Battlefield 6', ['#b7bfc4', '#f3f5f5', '#b53c0a'], ['#141a1f', '#212a31', '#ff7038'], { ...TITLE, font: 'Sofia Sans Condensed', round: 2, size: 17, messages: 'lines', avatars: 'square', background: 'camo', banner: 'ruins' }),
  template('hardwood', 'Hardwood', 'Inspired by NBA 2K', ['#dba566', '#fff8ec', '#b5301c'], ['#2a1a10', '#3d281a', '#ff9340'], { ...TITLE, font: 'Sofia Sans Condensed', round: 20, size: 17, background: 'balls', banner: 'court' }),
  template('badlands', 'Badlands', 'Inspired by Borderlands 4', ['#f2b63c', '#fff6dc', '#0f6b6b'], ['#2b2033', '#3d2f47', '#ffc93d'], { ...TITLE, font: 'Shantell Sans', round: 10, avatars: 'soft', background: 'halftone', banner: 'mesas' }),
  template('outbreak', 'Outbreak', 'Inspired by Resident Evil Requiem', ['#aeb6b2', '#f1f3f0', '#9c1b22'], ['#0b1010', '#182020', '#e0474c'], { ...TITLE, font: 'Atkinson Hyperlegible Next', round: 6, avatars: 'soft', background: 'germs', banner: 'mansion' }),
  template('big-hunt', 'Big Hunt', 'Inspired by Monster Hunter Wilds', ['#d9b98a', '#fbf3e3', '#1f6a62'], ['#26201a', '#393027', '#f0b559'], { ...TITLE, font: 'Nunito', round: 14, avatars: 'soft', background: 'claws', banner: 'bones' }),
  template('forest-song', 'Forest Song', 'Inspired by Ocarina of Time', ['#8fc08a', '#fbf8e6', '#2a6a35'], ['#10261c', '#1b3a2b', '#e8c85a'], { ...TITLE, font: 'Nunito', round: 22, background: 'leaves', banner: 'forest' }),
  template('night-ops', 'Night Ops', 'Inspired by Call of Duty', ['#b5b7a4', '#f3f3ea', '#4b5a1d'], ['#0c100c', '#192019', '#a5d65a'], { ...TITLE, font: 'Sofia Sans Condensed', round: 3, size: 17, messages: 'lines', avatars: 'square', background: 'contours', banner: 'patrol' }),
  template('gridiron', 'Gridiron', 'Inspired by Madden NFL', ['#7fb36b', '#f9faf5', '#17417a'], ['#10261a', '#1b3626', '#f2d14b'], { ...TITLE, font: 'Sofia Sans Condensed', round: 10, size: 17, avatars: 'soft', background: 'yards', banner: 'stadium' }),
  template('secret-agent', 'Secret Agent', 'Inspired by 007 First Light', ['#c9c4b8', '#fbfaf6', '#7a5a17'], ['#0a0c10', '#171b22', '#d9b563'], { ...TITLE, font: 'Figtree', round: 8, background: 'diamonds', banner: 'riviera' }),
  template('arcade', 'Arcade', 'Insert coin', ['#ffe45c', '#ffffff', '#2b4bff'], ['#0b0b16', '#1a1a2e', '#ffe45c'], { ...GAME, font: 'VT323', round: 0, size: 19, avatars: 'square', background: 'critters', banner: 'arcade' }),
  template('pocket', 'Pocket', 'Four shades of green', ['#a9ba4a', '#cfdb8a', '#2f5a33'], ['#12301c', '#1f4629', '#b5cc4e'], { ...GAME, font: 'VT323', round: 6, size: 19, messages: 'lines', avatars: 'square', background: 'dots', banner: 'arcade' }),
  template('quest', 'Quest', 'Castles and gold', ['#8a6f4d', '#f3e4c3', '#8c1f1f'], ['#1f1a17', '#352b24', '#e3b04b'], { ...GAME, font: 'Texturina', round: 6, avatars: 'soft', background: 'swords', banner: 'castle' }),
  template('starship', 'Starship', 'On the bridge', ['#b9c9d6', '#f4f8fb', '#c2410c'], ['#070d14', '#101d2b', '#4fd8e8'], { ...GAME, font: 'Oxanium', round: 5, background: 'hexagons', banner: 'space' }),
  template('blocks', 'Blocks', 'Dig and build', ['#8ccbf2', '#fdfbf4', '#3f7d2a'], ['#3b2a1e', '#523c2c', '#86c45a'], { ...GAME, font: 'VT323', round: 2, size: 19, avatars: 'square', background: 'bricks', banner: 'hills' }),
  template('racer', 'Racer', 'Red line', ['#d8d8d8', '#ffffff', '#d4111b'], ['#111111', '#222222', '#ff3b3b'], { ...GAME, font: 'Oxanium', round: 12, layout: 'float', messages: 'lines', background: 'checkers', banner: 'space' }),
];
export const FONT_NOTE = { VT323: 'pixels', Oxanium: 'spaceship', Texturina: 'fantasy', 'Sofia Sans Condensed': 'narrow', 'Shantell Sans': 'comic', Tahoma: 'old Windows' };
export const FONTS = ['Onest', 'Figtree', 'Rubik', 'Nunito', 'Atkinson Hyperlegible Next', 'VT323', 'Oxanium', 'Texturina', 'Sofia Sans Condensed', 'Shantell Sans', 'Tahoma'];
export const CHOICES = { layout: ['float', 'flat', 'retro'], messages: ['bubbles', 'lines'], avatars: ['circle', 'soft', 'square'], spacing: ['roomy', 'compact'], background: ['plain', 'dots', 'rabbits', 'waves', 'critters', 'swords', 'hexagons', 'bricks', 'checkers', 'flames', 'scanner', 'ladder', 'palms', 'camo', 'balls', 'halftone', 'germs', 'claws', 'leaves', 'contours', 'yards', 'diamonds', 'hedgehogs', 'daisies', 'girih', 'pines', 'lures'], faces: ['rabbits', 'letters'], banner: ['hills', 'arcade', 'castle', 'space', 'crypt', 'cockpit', 'jets', 'beach', 'ruins', 'court', 'mesas', 'mansion', 'bones', 'forest', 'patrol', 'stadium', 'riviera', 'campfire', 'van', 'minarets', 'papertown', 'rainbow', 'off'] };
export const RANGES = { round: [0, 32], size: [13, 20] };
const COLORS = ['ground', 'panel', 'accent'], MODES = ['light', 'dark'];

/** Keeps known settings with allowed values and drops everything else. What is missing comes from the original look. */
export function cleanLook(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(tr("That isn't a White Rabbit template."));
  const look = structuredClone(TEMPLATES[0]);
  look.id = typeof x.id === 'string' && /^[a-z0-9-]{1,40}$/.test(x.id) ? x.id : 'own';
  look.name = (typeof x.name === 'string' && x.name.trim().slice(0, 24)) || tr('My look');
  if (look.id === 'zeltragh' && look.name === 'Zeltragh') look.name = 'Lucky-extra'; // its name until 1.0
  delete look.group;
  look.about = TEMPLATES.find((t) => t.id === look.id)?.about ?? 'Made by you';
  for (const m of MODES) for (const c of COLORS) if (/^#[0-9a-f]{6}$/i.test(x[m]?.[c])) look[m][c] = x[m][c].toLowerCase();
  for (const [key, allowed] of Object.entries(CHOICES)) if (allowed.includes(x[key])) look[key] = x[key];
  for (const [key, [low, high]] of Object.entries(RANGES)) if (Number.isFinite(x[key])) look[key] = Math.round(Math.min(high, Math.max(low, x[key])));
  if (FONTS.includes(x.font)) look.font = x.font;
  return look;
}
/** Which part of a moving picture is seen: x and y in percent, and the zoom. Null for a picture that doesn't move. */
export const cleanAt = (at) => (Array.isArray(at) && at.length === 3 && at.every(Number.isFinite) ? [Math.min(100, Math.max(0, at[0])), Math.min(100, Math.max(0, at[1])), Math.min(8, Math.max(1, at[2]))] : null);
/** A look that is kept on this device. It may also name the person's own picture above the channels, which a shared one never does. */
export function ownLook(x) {
  const look = cleanLook(x), { id, at } = x.picture ?? {};
  return typeof id === 'string' && /^above-[a-z0-9-]{1,40}$/.test(id) ? { ...look, picture: { id, at: cleanAt(at) } } : look;
}
/** The text that people share. */
export function lookText({ id, about, group, picture, at, ...rest }, space = 1) { return JSON.stringify(rest, null, space); }
/** A template travels as an ordinary message, so it is end-to-end encrypted like every other. Older apps show it as a block of text. */
export const lookMessage = (look, at = null) => `\`\`\`white-rabbit-look\n${at ? JSON.stringify({ ...JSON.parse(lookText(look, 0)), at }) : lookText(look, 0)}\n\`\`\``;
export function lookIn(text) {
  const [, inside] = /^```white-rabbit-look\n([^\n]{2,3000})\n```$/.exec(text) ?? [];
  if (!inside) return null;
  try { const look = readLook(inside), at = cleanAt(JSON.parse(inside).at); return at ? { ...look, at } : look; } catch { return null; }
}
export function readLook(text) {
  let x;
  try { x = JSON.parse(text); } catch { throw new Error(tr("That isn't a White Rabbit template.")); }
  if (!MODES.some((m) => x?.[m])) throw new Error(tr("That isn't a White Rabbit template."));
  return cleanLook({ ...x, id: undefined });
}

/* ---------- colors ---------- */

const parts = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const mix = (a, b, share) => { const x = parts(a), y = parts(b); return `#${x.map((v, i) => Math.round(v + (y[i] - v) * share).toString(16).padStart(2, '0')).join('')}`; };
const light = (hex) => { const [r, g, b] = parts(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
const clearer = (on, a, b) => (contrast(a, on) >= contrast(b, on) ? a : b);
/** Moves a color toward the text color until it can be read on every one of the given backgrounds. */
function readable(color, ink, backgrounds, least = 4.5) {
  for (let share = 0; share < 1; share += 0.05) { const c = mix(color, ink, share); if (backgrounds.every((b) => contrast(c, b) >= least)) return c; }
  return ink;
}
/** Every shade of the app, worked out from the three chosen colors. Text always stays readable. */
export function shades({ ground, panel, accent }, layout) {
  let ink = clearer(panel, mix('#0c0a0c', accent, 0.1), mix('#ffffff', ground, 0.05));
  if (contrast(ink, panel) < 7) ink = clearer(panel, '#000000', '#ffffff');
  const main = layout === 'flat' && contrast(ink, ground) >= 7 ? ground : panel;
  const rail = mix(panel, ink, 0.05), raised = mix(panel, ink, 0.1), pick = mix(panel, accent, 0.2), all = [panel, main, rail, raised], onAccent = contrast('#160c10', accent) >= 4.5 ? clearer(accent, '#ffffff', '#160c10') : clearer(accent, '#ffffff', '#000000');
  return {
    '--ground': ground, '--side': panel, '--main': main, '--rail': rail, '--raised': raised, '--hover': `${ink}12`, '--line': `${ink}26`,
    '--text': ink, '--soft': readable(mix(ink, panel, 0.3), ink, all), '--faint': readable(mix(ink, panel, 0.45), ink, all),
    '--accent': accent, '--on-accent': onAccent, '--own': accent, '--on-own': onAccent, '--link': readable(accent, ink, all), '--pick': pick, '--pick-text': readable(accent, ink, [pick]),
    '--mention': `${accent}33`, '--mention-text': readable(accent, ink, [mix(panel, accent, 0.2), mix(main, accent, 0.2), mix(mix(panel, accent, 0.2), accent, 0.2)]),
    '--ok': readable('#1f9d5b', ink, all), '--bad': readable('#dd4a38', ink, all),
    '--scene': light(accent) > 0.7 ? mix(accent, '#1a1a1a', 0.6) : accent,
  };
}

/** A color that an admin chose for a title in everyone's app. It is moved toward black or white until it can be read on `on`,
 *  or on the panels of this person's look. */
export function titleColor(color, on, look, mode, layout = look.layout) {
  const backs = on ? [on] : [shades(look[mode], layout)['--side']];
  return readable(color ?? clearer(backs[0], '#000000', '#ffffff'), clearer(backs[0], '#000000', '#ffffff'), backs, 3);
}

/* ---------- background patterns ---------- */

const picture = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
const HEAD = '<ellipse cx="12" cy="11" rx="4" ry="11"/><ellipse cx="25" cy="11" rx="4" ry="11"/><ellipse cx="18.5" cy="28" rx="12" ry="10"/>';
const CRITTER = ['.##....##.', '.##....##.', '.##....##.', '.########.', '##########', '##.####.##', '##########', '####..####', '.########.', '..##..##..'], CARROT = ['......#.#.', '....#.##..', '.....####.', '....####..', '...#####..', '..####....', '.####.....', '###.......', '#.........'];
const sprite = (rows, x, y, size = 4) => rows.map((row, j) => [...row].map((dot, i) => (dot === '#' ? `<path d="M${x + i * size} ${y + j * size}h${size}v${size}h-${size}z"/>` : '')).join('')).join('');
const tile = (size, inside) => [picture(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${inside}</svg>`), `${size}px`];
const PATTERNS = {
  dots: (c) => [picture(`<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" fill="${c}"><circle cx="7" cy="7" r="3"/><circle cx="21" cy="21" r="3"/></svg>`), '28px'],
  rabbits: (c) => [picture(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" fill="${c}"><g transform="translate(14 12) rotate(-12 18 20)">${HEAD}</g><g transform="translate(72 68) rotate(14 18 20)">${HEAD}</g><circle cx="88" cy="30" r="4"/><circle cx="30" cy="90" r="4"/></svg>`), '120px'],
  waves: (c) => [picture(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" fill="none" stroke="${c}" stroke-width="4"><path d="M0 10q20-14 40 0t40 0M0 30q20-14 40 0t40 0"/></svg>`), '80px'],
  critters: (c) => [picture(`<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" fill="${c}" shape-rendering="crispEdges">${sprite(CRITTER, 14, 16)}${sprite(CARROT, 84, 82)}</svg>`), '128px'],
  swords: (c) => [picture(`<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140" fill="${c}"><g id="s">${['rotate(45 40 40)', 'rotate(-45 40 40)', 'translate(70 70) rotate(45 40 40)', 'translate(70 70) rotate(-45 40 40)'].map((t) => `<path transform="${t}" d="M40 6l4 7v38h9v5h-9v11h-8V56h-9v-5h9V13z"/>`).join('')}</g></svg>`), '140px'],
  hexagons: (c) => [picture(`<svg xmlns="http://www.w3.org/2000/svg" width="84" height="48.5" fill="none" stroke="${c}" stroke-width="2"><path d="M14 0L0 24.25l14 24.25h28L56 24.25 42 0zM56 24.25h28"/></svg>`), '84px'],
  bricks: (c) => [picture(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" fill="${c}" shape-rendering="crispEdges"><path d="M0 0h64v4H0zM0 32h64v4H0zM14 4h4v28h-4zM46 36h4v28h-4zM28 12h8v8h-8zM44 20h8v4h-8zM8 44h8v8H8zM28 52h8v4h-8z"/></svg>`), '64px'],
  checkers: (c) => [picture(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" fill="${c}" shape-rendering="crispEdges"><path d="M0 0h20v20H0zM20 20h20v20H20z"/></svg>`), '40px'],
  flames: (c) => tile(110, `<g fill="${c}"><path d="M28 8c4 13 18 17 18 33a18 18 0 0 1-36 0c0-8 4-12 7-18 2 5 4 6 6 7 1-8 1-14 5-22z"/><path transform="translate(82 60) scale(.8)" d="M0 0c4 13 18 17 18 33a18 18 0 0 1-36 0c0-8 4-12 7-18 2 5 4 6 6 7 1-8 1-14 5-22z"/><circle cx="78" cy="24" r="3"/><circle cx="92" cy="38" r="2"/><circle cx="24" cy="84" r="3"/><circle cx="38" cy="96" r="2"/></g>`),
  scanner: (c) => tile(150, `<g fill="none" stroke="${c}" stroke-width="2"><ellipse cx="75" cy="75" rx="62" ry="24"/><ellipse cx="75" cy="75" rx="40" ry="15"/><ellipse cx="75" cy="75" rx="18" ry="7"/><path d="M13 75h124M75 51v48M44 62V40M104 84V66M92 68V50"/></g><path fill="${c}" d="M40 34h8v8h-8zM100 60h8v8h-8zM88 44h8v8h-8zM0 0h3v10H0zM0 0h10v3H0z"/>`),
  ladder: (c) => tile(160, `<g fill="none" stroke="${c}" stroke-width="3"><path d="M20 26v-8h40M140 26v-8h-40M30 58v-8h30M130 58v-8h-30M20 102v8h40M140 102v8h-40M30 134v8h30M130 134v8h-30M4 80h52M156 80h-52"/><circle cx="80" cy="80" r="9"/><path d="M80 71v-9M71 80H60M89 80h11"/></g>`),
  palms: (c) => tile(130, `<g fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round">${['', 'translate(65 65)'].map((t) => `<path transform="${t}" d="M34 34c-3 9-3 16 1 24M34 32c-8-9-17-10-25-3M34 32c-3-12-11-17-20-15M34 32c1-12 9-18 18-16M34 32c8-8 17-8 23 0"/>`).join('')}</g>`),
  camo: (c) => tile(140, `<g fill="${c}"><path d="M10 18c14-14 30-4 42-8s26 2 22 14-18 6-24 16-22 14-30 4S0 28 10 18zM92 34c10-8 30-8 36 4s-6 14-4 24-14 14-20 4-24-22-12-32zM24 82c12-6 20 4 32 2s22 10 12 20-20 2-28 14-24 6-26-8 0-24 10-28zM90 96c10-6 32-4 34 8s-14 10-22 18-20 2-20-8 2-14 8-18z"/></g>`),
  balls: (c) => tile(120, `<g fill="none" stroke="${c}" stroke-width="3">${['translate(32 32)', 'translate(92 92) rotate(40)'].map((t) => `<g transform="${t}"><circle r="21"/><path d="M-21 0h42M0-21v42M-15-15a21 21 0 0 1 0 30M15-15a21 21 0 0 0 0 30"/></g>`).join('')}</g>`),
  halftone: (c) => tile(96, `<g fill="${c}">${Array.from({ length: 64 }, (_, i) => `<circle cx="${(i % 8) * 12 + 6}" cy="${Math.floor(i / 8) * 12 + 6}" r="${(1.2 + 3.6 * Math.abs(Math.sin(((i % 8) + Math.floor(i / 8)) * Math.PI / 8))).toFixed(1)}"/>`).join('')}</g>`),
  germs: (c) => tile(130, `<g fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round">${[[36, 38, 15], [96, 92, 20], [100, 26, 8], [28, 100, 8]].map(([x, y, r]) => `<g transform="translate(${x} ${y})"><circle r="${r}"/>${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<path transform="rotate(${a})" d="M0 ${-r}v-6m-3 0h6"/>`).join('')}</g>`).join('')}</g>`),
  claws: (c) => tile(140, `<g fill="${c}">${['translate(10 8)', 'translate(78 76) rotate(8)'].map((t) => `<g transform="${t}"><path d="M8 0q14 24 4 52Q0 28 8 0zM26-4q16 28 4 62-14-30-4-62zM44 0q14 24 4 52-12-24-4-52z"/></g>`).join('')}</g>`),
  leaves: (c) => tile(120, `<g fill="${c}">${['translate(30 34) rotate(35)', 'translate(90 28) rotate(-50)', 'translate(34 92) rotate(120)', 'translate(92 90) rotate(10)'].map((t) => `<path transform="${t}" d="M-1.5 24V6L-8 0l1-2 5.5 4V-8L-1-20q15 14 9 28-3 6-6.5 7V24zM-3-20q-15 14-9 28 3 6 7.5 7V8L-10 2-3 2z"/>`).join('')}</g>`),
  contours: (c) => tile(180, `<g fill="none" stroke="${c}" stroke-width="2"><path d="M20 60c-8-30 30-54 62-46s74 4 78 40-30 34-40 62-40 52-70 40-6-40-14-58-12-24-16-38z"/><path d="M36 60c-4-22 24-36 48-30s56 6 58 28-26 28-34 50-26 34-46 26-2-32-10-46-14-16-16-28z"/><path d="M54 60c0-14 18-20 34-14s34 4 34 16-20 20-26 36-14 18-22 14 0-24-6-32-14-12-14-20z"/><path d="M72 62c4-8 16-6 22-2s4 12-4 20-10 4-12-4-8-8-6-14z"/></g>`),
  yards: (c) => tile(120, `<path fill="${c}" d="M0 0h120v4H0zM0 60h120v4H0zM20 14h3v10h-3zM20 38h3v10h-3zM96 14h3v10h-3zM96 38h3v10h-3zM20 74h3v10h-3zM20 98h3v10h-3zM96 74h3v10h-3zM96 98h3v10h-3z"/>`),
  diamonds: (c) => tile(56, `<path fill="none" stroke="${c}" stroke-width="1.5" d="M28 0l28 28-28 28L0 28z"/><path fill="${c}" d="M28 21l7 7-7 7-7-7zM0-7l7 7-7 7-7-7zM56-7l7 7-7 7-7-7zM0 49l7 7-7 7-7-7zM56 49l7 7-7 7-7-7z"/>`),
  hedgehogs: (c) => tile(150, `<g fill="${c}">${['translate(12 18)', 'translate(150 92) scale(-1 1)'].map((t) => `<g transform="${t}"><path d="M4 34q4-10 12-12l-1-9 7 5 1-10 7 7 4-10 5 9 7-8 2 10 9-5-1 10 9-1-4 8 8 3-6 5H14Q4 37 4 34z"/><path d="M22 38h7v5h-7zM48 38h7v5h-7z"/></g>`).join('')}<circle cx="110" cy="36" r="4"/><circle cx="32" cy="112" r="4"/></g>`),
  daisies: (c) => tile(130, `<g fill="none" stroke="${c}" stroke-width="12" stroke-linecap="round">${['translate(34 34)', 'translate(98 96) rotate(20)'].map((t) => `<g transform="${t}">${[0, 60, 120, 180, 240, 300].map((a) => `<path transform="rotate(${a})" d="M0-12v-7"/>`).join('')}</g>`).join('')}</g><g fill="${c}"><circle cx="34" cy="34" r="5"/><circle cx="98" cy="96" r="5"/><circle cx="98" cy="30" r="4"/><circle cx="32" cy="98" r="4"/></g>`),
  girih: (c) => tile(100, `<g fill="none" stroke="${c}" stroke-width="2.5" stroke-linejoin="round"><path d="M28 28h44v44H28z"/><path d="M50 18.9L81.1 50 50 81.1 18.9 50z"/><circle cx="50" cy="50" r="10"/><path d="M50 18.9V0M50 81.1V100M18.9 50H0M81.1 50H100M28 28L0 0M72 28L100 0M28 72L0 100M72 72l28 28"/><path d="M0 16L16 0M84 0l16 16M0 84l16 16M100 84l-16 16"/></g>`),
  pines: (c) => tile(140, `<g fill="${c}">${['translate(34 12)', 'translate(106 76) scale(.8)'].map((t) => `<path transform="${t}" d="M0 0l12 17-5-1 10 16-6-1 9 17H4v9h-8v-9h-16l9-17-6 1L-7 16l-5 1z"/>`).join('')}</g><g fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round">${['translate(104 30)', 'translate(36 104) rotate(15)'].map((t) => `<g transform="${t}">${[0, 60, 120, 180, 240, 300].map((r) => `<path transform="rotate(${r})" d="M0 0v-17M-5-14l5 5 5-5"/>`).join('')}</g>`).join('')}</g>`),
  lures: (c) => tile(150, `<g fill="${c}"><path d="M14 34q20-20 44-2l14-11q-5 13 0 26l-14-10q-24 16-44-3zM27 31a3 3 0 1 0 .1 0z" fill-rule="evenodd"/><path transform="translate(86 92) rotate(-18)" d="M0 14q18-18 40-2l13-10q-5 12 0 24l-13-9q-22 14-40-3zM12 11a3 3 0 1 0 .1 0z" fill-rule="evenodd"/><path d="M110 46c-12-9-15-14-15-20a7.500 7.500 0 0 1 15-3 7.500 7.500 0 0 1 15 3c0 6-3 11-15 20z"/></g><g fill="none" stroke="${c}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M38 84v34a11 11 0 0 1-22 0v-6l6 6"/><circle cx="38" cy="80" r="4"/></g>`),
};
/** Whether anything of the background can be seen: around panels, or behind bubbles. */
export const showsBackground = (look) => look.layout === 'float' || look.messages === 'bubbles';

/* ---------- putting it on the page ---------- */

export const isDark = (mode) => (mode === 'auto' ? matchMedia('(prefers-color-scheme: dark)').matches : mode !== 'light');
const list = (o) => Object.entries(o).map(([k, v]) => `${k}: ${v};`).join(' ');

/** The style rules for a look. Colors that match the original look are left to app.css, so that it stays exactly as it is. */
export function rules(look, mode, own = null) {
  const c = look[mode], original = TEMPLATES[0][mode], same = COLORS.every((k) => c[k] === original[k]);
  let colors = { '--ground': c.ground, '--own': 'var(--accent)', '--on-own': 'var(--on-accent)', '--scene': c.accent };
  if (!same) {
    colors = shades(c, look.layout);
    if (c.ground === original.ground && c.panel === original.panel) for (const k of ['--main', '--rail', '--raised', '--hover', '--line', '--text', '--soft', '--faint', '--ok', '--bad']) delete colors[k];
  }
  Object.assign(colors, behind(look, c, own));
  // The red screen for a server that can't be reached has to stay red, whatever the look.
  return [`:root { ${list(form(look))} }`, `:root:not([data-trouble]) { ${list(colors)} }`];
}
/** What is seen behind the panels: a pattern or the person's own picture. */
function behind(look, c, own) {
  const [wall, size] = own ? [`url("${own}")`, 'cover'] : PATTERNS[look.background]?.(mix(c.ground, clearer(c.ground, '#000000', '#ffffff'), 0.07)) ?? ['none', 'auto'];
  return { '--wall': wall, '--wall-size': size };
}
function form(look) {
  const n = look.round, r = n <= 8 ? n : Math.round(8 + (n - 8) * 0.35), r2 = n <= 8 ? n * 1.5 : Math.round(12 + (n - 8) * 0.6);
  return { '--r': `${r}px`, '--r2': `${r2}px`, '--r3': `${r2 + Math.min(2, n)}px`, '--panel': `${n}px`, '--u': `${look.size / 15}px`, '--d': look.spacing === 'compact' ? 0.6 : 1, '--av': { circle: '50%', soft: '32%', square: '8%' }[look.avatars], '--font': look.font === 'Tahoma' ? "Tahoma, Verdana, 'DejaVu Sans'" : `'${look.font}'` };
}
const isLight = (look, shade) => light(look[shade].panel) > 0.35;
/** A forum can have a look of its own. It is the same set of colors and choices, for that part of the page only. */
export function forumRules(look, mode, own = null) {
  if (!look) return [];
  const c = look[mode], bright = isLight(look, mode);
  const colors = { ...shades(c, 'float'), ...behind(look, c, own), '--tint': bright ? '50%' : '85%', 'color-scheme': bright ? 'light' : 'dark', color: 'var(--text)', background: 'var(--ground) var(--wall) center / var(--wall-size)' };
  return [`.forum { ${list(form(look))} font-size: calc(15 * var(--u)); font-family: var(--font), system-ui, sans-serif; }`, `:root:not([data-trouble]) .forum { ${list(colors)} }`];
}
let forumSheet;
export function wearForum(look, mode, own) {
  if (!forumSheet) document.adoptedStyleSheets = [...document.adoptedStyleSheets, (forumSheet = new CSSStyleSheet())];
  forumSheet.replaceSync(forumRules(look, isDark(mode) ? 'dark' : 'light', own).join('\n'));
}
let sheet;
export function wear(look, mode, own) {
  const root = document.documentElement, shade = isDark(mode) ? 'dark' : 'light';
  if (!sheet) document.adoptedStyleSheets = [...document.adoptedStyleSheets, (sheet = new CSSStyleSheet())];
  sheet.replaceSync(rules(look, shade, own).join('\n'));
  // Someone may choose dark panels for the light mode. Form fields and scroll bars follow the panels then.
  root.dataset.theme = isLight(look, shade) ? 'light' : 'dark';
  root.dataset.layout = look.layout;
  root.dataset.messages = look.messages;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', look[shade].panel);
}
