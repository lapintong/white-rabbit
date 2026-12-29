// How a forum is set up for everyone, by those who may manage it: its banner, its levels, and how titles look.
import { tr } from './i18n.js';
import { api, prefs, toast, upload } from './store.js';
import { Dialog, Form, Icon, IconButton, closeModal, html, pickFile, useEffect, useRef, useState } from './ui.js';
import { FONTS, FONT_NOTE, isDark, titleColor } from './look.js';

/* ---------- names of the levels ---------- */

const MAX_LEVELS = 5;
const LEVELS = [() => [tr('category'), tr('categories')], () => [tr('sub category'), tr('sub categories')], () => [tr('section'), tr('sections')], () => [tr('sub section'), tr('sub sections')], () => [tr('group::level'), tr('groups::level')]];
const usualName = (kind) => (kind === 'topic' ? [tr('topic'), tr('topics')] : kind === 'post' ? [tr('post'), tr('posts')] : LEVELS[kind - 1]());
/** What a level, a topic or a post is called in this forum. `own` says that an admin chose the name. */
export function kindOf(setup, kind) {
  const chosen = setup.words[kind] ?? setup.levels[kind - 1], [one, many] = usualName(kind);
  return chosen ? { ...chosen, own: true } : { one, many };
}

/* ---------- how titles look ---------- */

/** The style rules for a title. In a bar, its background belongs to the whole bar. */
export function titleStyle(s, bar = false) {
  if (!s) return undefined;
  const look = prefs.forumLook ?? prefs.look, mode = isDark(prefs.theme) ? 'dark' : 'light', css = {};
  if (s.font) css.fontFamily = `'${s.font}', var(--font), system-ui, sans-serif`;
  if (s.size) { css.fontSize = `calc(${s.size} * var(--u))`; css.lineHeight = 1.25; }
  if (s.bold !== undefined) css.fontWeight = s.bold ? 700 : 400;
  if (s.italic) css.fontStyle = 'italic';
  if (s.underline || s.strike) css.textDecoration = [s.underline && 'underline', s.strike && 'line-through'].filter(Boolean).join(' ');
  if (s.caps) css.textTransform = 'uppercase';
  if (s.spacing) css.letterSpacing = `${s.spacing / 40}em`;
  if (s.color || s.back) css.color = titleColor(s.color, s.back, look, mode, prefs.forumLook ? 'float' : look.layout);
  if (s.back && !bar) Object.assign(css, { background: s.back, padding: '3px 10px', borderRadius: 'var(--r)' });
  if (s.align) Object.assign(css, { display: 'block', width: '100%', textAlign: s.align });
  return css;
}
export const barStyle = (s) => (s?.back ? { background: s.back, color: titleColor(null, s.back, prefs.look, 'dark') } : undefined);

const SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 60];
const TOGGLES = [['bold', 'bold', () => tr('Bold')], ['italic', 'italic', () => tr('Italic')], ['underline', 'underline', () => tr('Underline')], ['strike', 'strike', () => tr('Strikethrough')], ['caps', 'caps', () => tr('Capital letters')]];
const ALIGN = [['left', 'alignleft', () => tr('Align left')], ['center', 'aligncenter', () => tr('Center')], ['right', 'alignright', () => tr('Align right')]];
/** The tools for one title, with a sample of the result. */
export function StyleEditor({ value, onChange, sample }) {
  const s = value ?? {}, put = (patch) => onChange(Object.fromEntries(Object.entries({ ...s, ...patch }).filter(([, v]) => v !== undefined)));
  const color = (key, label, start) => html`<span class="color"><label class="color"><input type="color" value=${s[key] ?? start} onInput=${(e) => put({ [key]: e.target.value })} /> ${label}</label>${s[key] && html`<${IconButton} icon="x" size=${14} label=${tr`Remove: ${label}`} onClick=${() => put({ [key]: undefined })} />`}</span>`;
  return html`<div class="style-bar" role="toolbar" aria-label="Title style">
      <select aria-label="Font" value=${s.font ?? ''} onChange=${(e) => put({ font: e.target.value || undefined })}><option value="">${tr('Usual font')}</option>${FONTS.map((f) => html`<option value=${f}>${f}${FONT_NOTE[f] && ` (${tr(FONT_NOTE[f])})`}</option>`)}</select>
      <select aria-label="Text size" value=${s.size ?? ''} onChange=${(e) => put({ size: Number(e.target.value) || undefined })}><option value="">${tr('Usual size')}</option>${SIZES.map((n) => html`<option value=${n}>${n}</option>`)}</select><i></i>
      ${TOGGLES.map(([key, icon, say]) => { const on = s[key] ?? key === 'bold'; return html`<${IconButton} icon=${icon} size=${17} label=${say()} on=${on} onClick=${() => put({ [key]: key === 'bold' ? !on : !on || undefined })} />`; })}<i></i>
      ${ALIGN.map(([key, icon, say]) => html`<${IconButton} icon=${icon} size=${17} label=${say()} on=${(s.align ?? 'left') === key} onClick=${() => put({ align: key === 'left' ? undefined : key })} />`)}<i></i>
      ${color('color', tr('Text color'), '#888888')}${color('back', tr('Background'), '#444444')}
      <label class="space">Letter spacing<input type="range" min="0" max="20" value=${s.spacing ?? 0} onInput=${(e) => put({ spacing: Number(e.target.value) || undefined })} /></label></div>
    <div class="sample"><span style=${{ display: 'inline-block', ...titleStyle(s) }}>${sample}</span></div>`;
}

/* ---------- the banner ---------- */

const WIDTH = 1920, SHAPES = [[6, () => tr('Slim')], [4, () => tr('Medium')], [3, () => tr('Tall')]];
/** The part of the picture that shows, in the picture's own pixels. x and y go from 0 to 1. */
function cut({ image, shape, zoom, x, y }) {
  const width = Math.min(image.width, image.height * shape) / zoom, height = width / shape;
  return [(image.width - width) * x, (image.height - height) * y, width, height];
}
function draw(canvas, banner, width) {
  canvas.width = Math.max(1, Math.round(width)); canvas.height = Math.max(1, Math.round(width / banner.shape));
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(banner.image, ...cut(banner), 0, 0, canvas.width, canvas.height);
}
/** Cut to shape and made small on this device, so the rest of the picture and its hidden details are never sent. */
async function sendBanner(banner) {
  const canvas = document.createElement('canvas');
  draw(canvas, banner, Math.min(WIDTH, cut(banner)[2]));
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/webp', 0.88));
  const { id } = await upload(new File([blob], 'banner', { type: blob.type }));
  return { id, width: canvas.width, height: canvas.height };
}
function Banner({ banner, onChange }) {
  const canvas = useRef(), drag = useRef();
  useEffect(() => { if (banner?.image) draw(canvas.current, banner, 1200); }, [banner]);
  const choose = async () => {
    const file = await pickFile('image/png,image/jpeg,image/gif,image/webp');
    if (!file) return;
    let image;
    try { image = await createImageBitmap(file); } catch { return toast(tr("This device can't show that picture."), true); }
    const ratio = image.width / image.height, [shape] = SHAPES.reduce((a, b) => (Math.abs(Math.log(b[0] / ratio)) < Math.abs(Math.log(a[0] / ratio)) ? b : a));
    onChange({ image, shape, zoom: 1, x: 0.5, y: 0.5 });
  };
  const put = (patch) => onChange({ ...banner, ...patch }), within = (n) => Math.min(1, Math.max(0, n));
  const move = (e) => {
    if (!drag.current) return;
    const { x, y, from } = drag.current, [, , w, h] = cut(banner), scale = w / canvas.current.clientWidth, room = [banner.image.width - w, banner.image.height - h];
    put({ x: room[0] > 0 ? within(from.x - ((e.clientX - x) * scale) / room[0]) : 0.5, y: room[1] > 0 ? within(from.y - ((e.clientY - y) * scale) / room[1]) : 0.5 });
  };
  const slide = (label, key, min, max) => html`<label>${label}<input type="range" min=${min} max=${max} step="0.01" value=${banner[key]} onInput=${(e) => put({ [key]: Number(e.target.value) })} /></label>`;
  return html`${banner?.image ? html`<canvas ref=${canvas} class="banner-now" role="img" aria-label="Banner" onPointerDown=${(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, from: banner }; }} onPointerMove=${move} onPointerUp=${() => { drag.current = null; }}></canvas>
      <div class="banner-tools"><div class="seg" role="group" aria-label="Shape of the banner">${SHAPES.map(([n, say]) => html`<button type="button" aria-pressed=${banner.shape === n} onClick=${() => put({ shape: n })}>${say()}</button>`)}</div>
        ${slide(tr('Zoom'), 'zoom', 1, 4)}${slide(tr('Left or right'), 'x', 0, 1)}${slide(tr('Up or down'), 'y', 0, 1)}</div>`
    : banner ? html`<img class="banner-now" src=${`/files/${banner.id}`} width=${banner.width} height=${banner.height} alt="Banner" />` : html`<div class="banner-none">This forum has no banner.</div>`}
    <p><small>Any picture works, wide ones best. It is cut to shape on your device and fits every window. Whoever runs the server can see it, like the picture of a community.</small></p>
    <div class="buttons"><button type="button" class="btn quiet" onClick=${choose}><${Icon} name="image" size=${17} /> Choose a picture</button>${banner && html`<button type="button" class="btn quiet" onClick=${() => onChange(null)}><${Icon} name="trash" size=${17} /> Remove the banner</button>`}</div>`;
}

/* ---------- the levels ---------- */

function Levels({ levels, words, onLevels, onWords }) {
  const rows = [...levels.map((v, i) => [i + 1, v, (next) => onLevels(levels.map((x, j) => (j === i ? next : x)))]), ...['topic', 'post'].map((k) => [k, words[k], (next) => onWords({ ...words, [k]: next })])];
  const name = (k, v) => v?.one || usualName(k)[0];
  const put = (v, save, part) => (e) => { const next = { one: '', many: '', ...v, [part]: e.target.value }; save(next.one || next.many ? next : null); };
  return html`<label class="level-count"><span>Levels above the topics<small> (1 to 5)</small></span><select value=${levels.length} onChange=${(e) => onLevels(Array.from({ length: Number(e.target.value) }, (_, i) => levels[i] ?? null))}>${Array.from({ length: MAX_LEVELS }, (_, i) => html`<option value=${i + 1}>${i + 1}</option>`)}</select></label>
    <p class="level-path">${rows.map(([k, v], i) => html`${i > 0 && html`<${Icon} name="down" size=${14} />`}<span>${name(k, v)}</span>`)}</p>
    <div class="levels"><div class="labels"><span></span><span>Name</span><span>When there are several</span></div>
      ${rows.map(([k, v, save]) => { const [one, many] = usualName(k), label = typeof k === 'number' ? tr`Level ${k}` : one; return html`<div key=${k}><span>${label}</span><input type="text" maxlength="30" value=${v?.one ?? ''} placeholder=${one} aria-label=${tr`${label}: name`} onInput=${put(v, save, 'one')} /><input type="text" maxlength="30" value=${v?.many ?? ''} placeholder=${v?.one || many} aria-label=${tr`${label}: name for several`} onInput=${put(v, save, 'many')} /></div>`; })}</div>
    <p><small>Empty names are shown in each person's own language. To take levels away, first move or delete the sections on them.</small></p>`;
}

/* ---------- the dialog ---------- */

const TABS = [['banner', () => tr('Banner')], ['levels', () => tr('Levels')], ['titles', () => tr('Titles')]];
export function CustomiseForum({ c, setup }) {
  const [tab, setTab] = useState('banner'), [banner, setBanner] = useState(setup.banner), [levels, setLevels] = useState(setup.levels), [words, setWords] = useState(setup.words), [styles, setStyles] = useState(setup.styles), [title, setTitle] = useState('forum');
  const now = { levels, words }, titles = ['forum', ...levels.map((_, i) => i + 1), 'topic'], shown = titles.includes(title) ? title : 'forum', name = (k) => (k === 'forum' ? tr('Name of the forum') : kindOf(now, k).one);
  const save = async () => {
    const named = (v) => (v?.one ? v : v?.many ? { one: v.many, many: v.many } : null);
    const sent = banner?.image ? await sendBanner(banner) : banner;
    await api('PATCH', `/channels/${c.id}/forum`, { banner: sent, levels: levels.map(named), words: { topic: named(words.topic), post: named(words.post) }, styles });
    closeModal();
    toast(tr('The forum was changed for everyone'));
  };
  return html`<${Dialog} wide title="Customise forum"><${Form} action="Save" onSubmit=${save}><div class="customise">
    <div class="seg" role="tablist">${TABS.map(([k, say]) => html`<button type="button" role="tab" aria-selected=${tab === k} aria-pressed=${tab === k} onClick=${() => setTab(k)}>${say()}</button>`)}</div>
    ${tab === 'banner' ? html`<${Banner} banner=${banner} onChange=${setBanner} />` : tab === 'levels' ? html`<${Levels} levels=${levels} words=${words} onLevels=${setLevels} onWords=${setWords} />`
    : html`<label class="level-count"><span>Titles to change</span><select value=${shown} onChange=${(e) => setTitle(e.target.value === 'forum' || e.target.value === 'topic' ? e.target.value : Number(e.target.value))}>${titles.map((k) => html`<option value=${k}>${name(k)}</option>`)}</select></label>
      <${StyleEditor} key=${shown} value=${styles[shown]} onChange=${(v) => setStyles({ ...styles, [shown]: Object.keys(v).length ? v : null })} sample=${shown === 'forum' ? c.name : name(shown)} />
      ${styles[shown] && html`<p><button type="button" class="link" onClick=${() => setStyles({ ...styles, [shown]: null })}>Back to the usual style</button></p>`}
      <p><small>Everyone sees these titles. Colors are made lighter or darker where someone's own look would make them hard to read. A single section can have a style of its own: choose Change in its menu.</small></p>`}</div><//><//>`;
}
