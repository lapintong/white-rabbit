// The box in which forum posts are written. It looks like a text field, but pictures stand in the text, where they can be dragged
// to another place and made larger or smaller at their corners. Everything else in it is plain text.
import { tr } from './i18n.js';
import { SIDES, SMALLEST, hasSpot, spot, spotIn, atSpots, withoutSpots } from './places.js';
import { Icon, IconButton, html, useEffect, useLayoutEffect, useRef, useState } from './ui.js';

const isPic = (n) => n.nodeType === 1 && n.classList.contains('pic');
const limit = (n) => Math.round(Math.min(100, Math.max(SMALLEST, n)));

/* ---------- between the box and its text ---------- */

/** Every piece of the box in order: letters, line breaks and pictures. Browsers write a line break in several ways. */
function pieces(root) {
  const out = [];
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) out.push({ n, text: n.data });
      else if (isPic(n)) out.push({ n, pic: n });
      else if (n.nodeName === 'BR') out.push({ n, text: '\n' });
      else { if (/^(DIV|P)$/.test(n.nodeName) && out.length) out.push({ n, text: '\n', block: true }); walk(n); }
    }
  };
  walk(root);
  return out;
}
/** The text with a spot for each picture, and the pictures in that order. */
function read(root) {
  const pics = [];
  let text = '';
  for (const p of pieces(root)) text += p.pic ? spot(pics.push(p.pic) - 1) : withoutSpots(p.text).replaceAll('\u00a0', ' ');
  return { text, pics };
}
/** Where a point of the page's selection is in that text. */
function offsetOf(root, node, at) {
  const range = document.createRange();
  range.setStart(root, 0); range.setEnd(node, at);
  const part = document.createElement('div');
  part.append(range.cloneContents());
  return read(part).text.length;
}
function pointAt(root, offset) {
  let left = offset;
  for (const { n, text, pic } of pieces(root)) {
    const size = pic ? 1 : text.length;
    if (n.nodeType === 3 ? left <= size : left < size) return n.nodeType === 3 ? [n, left] : [n.parentNode, [...n.parentNode.childNodes].indexOf(n) + left];
    left -= size;
  }
  return [root, root.childNodes.length];
}

/* ---------- the box ---------- */

/**
 * `control` (a ref) gets: text(), pics(), select(from, to), replace(from, to, text), selection(), place(key, src, file), remove(key), focus(), clear().
 * A `src` can be a promise. `start` is { text with spots, pics: [{ key, src, name, side, width }] }.
 */
export function Paper({ control, start, label, hidden, onChange, onFiles, onKeyDown }) {
  const box = useRef(), [chosen, setChosen] = useState(null), [, redraw] = useState(0), caret = useRef(null), line = useRef();
  const changed = () => { const t = box.current; t.classList.toggle('blank', !read(t).text.replace(/\n/g, '') && !t.querySelector('.pic')); onChange?.(); };

  const make = ({ key, src, name, side = 'left', width = 50 }) => {
    const el = document.createElement('span'), img = document.createElement('img');
    el.className = 'pic'; el.contentEditable = 'false'; el.tabIndex = 0; el.dataset.key = key;
    Object.assign(img, { src: src.then ? 'data:,' : src, alt: name, draggable: false });
    src.then?.((url) => { img.src = url; }, () => {});
    el.append(img, ...['left', 'right'].map((x) => Object.assign(document.createElement('i'), { className: `corner ${x}` })));
    show(el, side, width);
    return el;
  };
  const show = (el, side, width) => { el.dataset.side = side; el.dataset.width = width; el.style.width = `${width}%`; el.setAttribute('role', 'img'); el.setAttribute('aria-label', tr`Picture ${el.querySelector('img')?.alt ?? ''}, ${{ left: tr('on the left'), center: tr('in the middle'), right: tr('on the right') }[side]}, ${width} % wide`); };
  const pick = (el) => { box.current.querySelectorAll('.pic.chosen').forEach((x) => x.classList.remove('chosen')); el?.classList.add('chosen'); setChosen(el); };
  const set = (el, side, width) => { show(el, side, limit(width)); redraw((n) => n + 1); changed(); };
  const move = (el, offset) => { const [n, at] = pointAt(box.current, offset), r = document.createRange(); r.setStart(n, at); el.remove(); r.insertNode(el); box.current.normalize(); changed(); };
  const drop = (el) => { el.remove(); pick(null); box.current.normalize(); changed(); box.current.focus(); };
  /** To the start of the line before or after. */
  const shift = (el, by) => {
    const { text, pics } = read(box.current), here = text.indexOf(spot(pics.indexOf(el))), rest = text.slice(0, here) + text.slice(here + 1);
    const before = rest.lastIndexOf('\n', here - 1), to = by < 0 ? (here > before + 1 ? before + 1 : rest.lastIndexOf('\n', before - 1) + 1) : (rest.indexOf('\n', here) + 1 || rest.length);
    el.remove();
    move(el, Math.max(0, to));
    el.scrollIntoView({ block: 'nearest' });
    el.focus();
  };
  const selection = () => {
    const s = getSelection(), t = box.current;
    if (!s.rangeCount || !t.contains(s.anchorNode)) return caret.current ?? (() => { const n = read(t).text.length; return [n, n]; })();
    const r = s.getRangeAt(0);
    return [offsetOf(t, r.startContainer, r.startOffset), offsetOf(t, r.endContainer, r.endOffset)];
  };
  const select = (from, to = from) => { box.current.focus(); getSelection().setBaseAndExtent(...pointAt(box.current, from), ...pointAt(box.current, to)); };

  useLayoutEffect(() => {
    const t = box.current;
    try { t.contentEditable = 'plaintext-only'; } catch { t.contentEditable = 'true'; }
    for (const part of start.text.split(atSpots)) if (hasSpot.test(part)) { const p = start.pics[spotIn(part)]; if (p) t.append(make(p)); } else if (part) t.append(part);
    changed();
    control.current = {
      text: () => read(t).text,
      pics: () => read(t).pics.map((el) => ({ key: el.dataset.key, side: el.dataset.side, width: Number(el.dataset.width) })),
      selection, select, focus: () => { const n = read(t).text.length; select(n); },
      // As if it was typed, so that it can be undone.
      replace: (from, to, text) => { select(from, to); text ? document.execCommand('insertText', false, text) : document.execCommand('delete'); changed(); },
      /** A new picture where the cursor is, at most half as wide as the post. */
      place: (p) => {
        const el = make(p), img = el.querySelector('img'), [at] = selection();
        img.addEventListener('load', () => { if (!el.dataset.sized) { el.dataset.sized = '1'; set(el, el.dataset.side, Math.min(Number(el.dataset.width), img.naturalWidth / t.clientWidth * 100)); } }, { once: true });
        move(el, at);
        caret.current = [at + 1, at + 1];
        pick(el);
      },
      remove: (key) => { const el = [...t.querySelectorAll('.pic')].find((x) => x.dataset.key === key); if (el) { el.remove(); pick(null); changed(); } },
      clear: () => { t.textContent = ''; caret.current = null; pick(null); changed(); },
    };
  }, []);
  // The cursor's place is remembered, because a click on a button takes it away.
  useEffect(() => {
    const look = () => { const s = getSelection(), t = box.current; if (s.rangeCount && t?.contains(s.anchorNode) && !s.anchorNode.parentElement?.closest('.pic')) caret.current = selection(); };
    document.addEventListener('selectionchange', look);
    return () => document.removeEventListener('selectionchange', look);
  }, []);

  /** Where a picture would go if it was let go here: between which letters, and on which side. */
  const target = (e, el) => {
    const t = box.current, area = t.getBoundingClientRect(), x = Math.min(area.right - 4, Math.max(area.left + 4, e.clientX)), y = Math.min(area.bottom - 4, Math.max(area.top + 4, e.clientY));
    const spotAt = document.caretPositionFromPoint?.(x, y), r = spotAt ? [spotAt.offsetNode, spotAt.offset] : (() => { const q = document.caretRangeFromPoint?.(x, y); return q && [q.startContainer, q.startOffset]; })();
    const part = (x - area.left) / area.width, side = part < 0.34 ? 'left' : part > 0.66 ? 'right' : 'center';
    const over = [...t.querySelectorAll('.pic')].find((p) => p !== el && p.contains(document.elementFromPoint(x, y)));
    if (over) return { side, point: [over.parentNode, [...over.parentNode.childNodes].indexOf(over) + (part > 0.5 ? 1 : 0)] };
    if (!r || !t.contains(r[0]) || el?.contains(r[0])) return { side, point: null };
    return { side, point: r };
  };
  /** In front of the word there, so that a picture never splits one. */
  const wordAt = (point) => { const { text } = read(box.current); let at = point ? offsetOf(box.current, ...point) : text.length; while (at > 0 && !/\s/.test(text[at - 1]) && !hasSpot.test(text[at - 1])) at--; return at; };
  const mark = (to) => {
    const t = box.current, m = line.current, area = t.parentNode.getBoundingClientRect(), own = t.getBoundingClientRect();
    m.hidden = !to;
    if (!to) return;
    const r = document.createRange();
    if (to.point) r.setStart(...to.point);
    const at = to.point && (r.getClientRects()[0] ?? (to.point[0].nodeType === 1 && to.point[0].childNodes[to.point[1]]?.getBoundingClientRect?.()));
    Object.assign(m.style, { top: `${(at?.top ?? own.bottom - 12) - area.top}px`, left: `${own.left - area.left + 8}px`, width: `${own.width - 16}px` });
    m.dataset.side = to.side;
  };
  const down = (e) => {
    const el = e.target.closest?.('.pic'), t = box.current;
    if (!el) return pick(null);
    if (e.button) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    pick(el);
    const corner = e.target.closest('.corner'), x0 = e.clientX, y0 = e.clientY, frame = el.getBoundingClientRect(), full = t.clientWidth - 2 * parseFloat(getComputedStyle(t).paddingLeft);
    if (!corner && e.pointerType === 'touch') return; // a finger scrolls. The buttons move the picture.
    let moving = false, to = null;
    const go = (v) => {
      if (corner) return set(el, el.dataset.side, (el.dataset.side === 'center' ? 2 * Math.abs(v.clientX - (frame.left + frame.right) / 2) : corner.classList.contains('right') ? v.clientX - frame.left : frame.right - v.clientX) / full * 100);
      if (!moving && Math.hypot(v.clientX - x0, v.clientY - y0) < 6) return;
      moving = true;
      el.classList.add('moving');
      mark(to = target(v, el));
    };
    const end = (v) => {
      for (const [k, f] of [['pointermove', go], ['pointerup', end], ['pointercancel', end], ['keydown', stop]]) removeEventListener(k, f, true);
      el.classList.remove('moving');
      mark(null);
      if (moving && to && v?.type === 'pointerup') { const at = wordAt(to.point), here = offsetOf(t, el.parentNode, [...el.parentNode.childNodes].indexOf(el)); el.remove(); move(el, at > here ? at - 1 : at); set(el, to.side, Number(el.dataset.width)); el.focus({ preventScroll: true }); }
    };
    const stop = (k) => { if (k.key === 'Escape') { k.stopPropagation(); k.preventDefault(); end(); } };
    for (const [k, f] of [['pointermove', go], ['pointerup', end], ['pointercancel', end], ['keydown', stop]]) addEventListener(k, f, true);
  };
  const key = (e) => {
    const el = e.target.closest?.('.pic');
    if (el) {
      const { side, width } = el.dataset, w = Number(width), turn = (by) => set(el, SIDES[Math.min(2, Math.max(0, SIDES.indexOf(side) + by))], w);
      const act = { ArrowLeft: () => turn(-1), ArrowRight: () => turn(1), ArrowUp: () => shift(el, -1), ArrowDown: () => shift(el, 1), '+': () => set(el, side, w + 5), '-': () => set(el, side, w - 5), Delete: () => drop(el), Backspace: () => drop(el), Escape: () => { pick(null); select(...(caret.current ?? [0])); } }[e.key];
      if (act && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); act(); }
      return;
    }
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.isComposing && box.current.contentEditable === 'true') { e.preventDefault(); document.execCommand('insertLineBreak'); }
    onKeyDown?.(e);
  };
  const take = (e) => {
    const data = e.clipboardData ?? e.dataTransfer, files = data?.files;
    if (files?.length) {
      e.preventDefault(); e.stopPropagation();
      if (e.dataTransfer) { const { point, side } = target(e), at = wordAt(point); select(at); caret.current = [at, at]; return onFiles([...files], side); }
      return onFiles([...files]);
    }
    // Text from other programs comes without its formatting.
    if (e.clipboardData) { e.preventDefault(); const text = withoutSpots(data.getData('text/plain').replace(/\r\n?/g, '\n')); if (text) document.execCommand('insertText', false, text); }
  };
  /** Pictures that were deleted together with text around them. */
  const input = () => { if (chosen && !box.current.contains(chosen)) pick(null); changed(); };

  const at = chosen && { side: chosen.dataset.side, width: Number(chosen.dataset.width) };
  return html`<div class="paper-wrap" hidden=${hidden}>
    <div ref=${box} class="paper blank" role="textbox" aria-multiline="true" aria-label=${label} data-hint=${label} onInput=${input} onPaste=${take} onDrop=${take} onDragOver=${(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
      onPointerDown=${down} onKeyDown=${key} onFocusCapture=${(e) => { const el = e.target.closest('.pic'); if (el) pick(el); }}></div>
    <div ref=${line} class="drop-line" hidden></div>
    ${chosen && html`<div class="pic-tools" role="toolbar" aria-label="Picture">
      ${[['alignleft', tr('To the left, text beside it'), 'left'], ['aligncenter', tr('In the middle, between the lines'), 'center'], ['alignright', tr('To the right, text beside it'), 'right']].map(([icon, say, side]) => html`<${IconButton} key=${side} icon=${icon} size=${17} on=${at.side === side} label=${say} onClick=${() => set(chosen, side, at.width)} />`)}
      <i></i><${IconButton} icon="up" size=${17} label="Move up" onClick=${() => shift(chosen, -1)} /><${IconButton} icon="arrowdown" size=${17} label="Move down" onClick=${() => shift(chosen, 1)} />
      <i></i><${IconButton} icon="minus" size=${17} label="Smaller" onClick=${() => set(chosen, at.side, at.width - 10)} /><output>${at.width} %</output><${IconButton} icon="plus" size=${17} label="Larger" onClick=${() => set(chosen, at.side, at.width + 10)} />
      <i></i><${IconButton} icon="trash" size=${17} label="Remove the picture" onClick=${() => drop(chosen)} /></div>`}</div>`;
}
