// Link previews. The server fetches the page for the sender, whose app then seals title, text and a small picture inside the
// message. So those who read it contact nobody, neither the site nor the server.
import { tr } from './i18n.js';
import { linksIn } from './md.js';
import { api, prefs, state } from './store.js';
import { html } from './ui.js';

const MOST = 3, PICTURE = 14_000; // letters of a picture, so that three of them fit into a message
const words = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

export const canPreview = () => state.info?.api >= 8 && state.config.linkPreviews !== false;
/** Links to White Rabbit itself say nothing that a preview could add, and an invite is nobody else's business. */
const wanted = (url) => { try { const u = new URL(url); return u.origin !== location.origin && u.host !== (state.config.address && new URL(state.config.address).host) && !/^\/(invite|owner|create|c)\//.test(u.pathname); } catch { return false; } };

/** Makes a picture small enough to travel inside the message. */
async function shrink({ mime, data }) {
  const bytes = Uint8Array.from(atob(data), (x) => x.charCodeAt(0)), bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
  try {
    if (bmp.width < 32 || bmp.height < 32) return null;
    for (const [side, quality] of [[400, 0.7], [320, 0.6], [240, 0.5], [160, 0.5]]) {
      const k = Math.min(1, side / bmp.width, side / bmp.height), canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(bmp.width * k)), height: Math.max(1, Math.round(bmp.height * k)) });
      const pen = canvas.getContext('2d');
      pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height); // some browsers can only write JPEG, which has no see-through parts
      pen.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      let src = canvas.toDataURL('image/webp', quality);
      if (!src.startsWith('data:image/webp')) src = canvas.toDataURL('image/jpeg', quality);
      if (src.length <= PICTURE) return { src, width: canvas.width, height: canvas.height };
    }
    return null;
  } finally { bmp.close(); }
}

/** What goes into the message: { previews } or nothing. Without an answer the message simply goes without. `old` are those it already had. */
export async function withPreviews(c, body, old = []) {
  const urls = [...new Set(linksIn(body).filter(wanted))].slice(0, MOST), kept = cleanPreviews(old, body).filter((p) => urls.includes(p.url)), missing = urls.filter((u) => !kept.some((p) => p.url === u));
  if (c.guildId && missing.length && canPreview() && prefs.previews !== false) {
    const answer = await Promise.race([api('POST', `/channels/${c.id}/previews`, { urls: missing }).catch(() => null), new Promise((r) => setTimeout(r, 7000))]);
    for (const [i, p] of (answer?.previews ?? []).entries()) if (p) kept.push({ url: missing[i], title: words(p.title, 200), about: words(p.about, 300), site: words(p.site, 60), ...(p.picture && { picture: await shrink(p.picture).catch(() => null) }) });
  }
  const previews = cleanPreviews(kept, body).sort((a, b) => urls.indexOf(a.url) - urls.indexOf(b.url));
  return previews.length > 0 && { previews };
}
/** A preview comes from another person's app, so only what this app would make itself is kept, and only for links in the text. */
export function cleanPreviews(list, body) {
  if (!Array.isArray(list)) return [];
  const links = linksIn(body);
  return list.slice(0, MOST).filter((p) => p && typeof p.url === 'string' && links.includes(p.url)).map((p) => {
    const { src, width, height } = p.picture ?? {}, fits = typeof src === 'string' && src.length <= PICTURE && /^data:image\/(webp|jpeg);base64,[\w+/=]+$/.test(src) && [width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 400);
    return { url: p.url, title: words(p.title, 200), about: words(p.about, 300), site: words(p.site, 60), ...(fits && { picture: { src, width, height } }) };
  }).filter((p) => p.title || p.picture);
}

/** The address is always shown, because the other words are whatever the site says about itself. */
export function Previews({ m }) {
  const list = m.locked ? [] : cleanPreviews(m.previews, m.content);
  return list.length > 0 && html`<div class="previews">${list.map((p) => html`<a key=${p.url} class=${`link-card ${p.picture ? (p.picture.width >= p.picture.height * 1.3 ? 'wide' : 'side') : ''}`} href=${p.url} target="_blank" rel="noopener noreferrer" title=${p.url}>
  ${p.picture && html`<img src=${p.picture.src} width=${p.picture.width} height=${p.picture.height} alt="" loading="lazy" />`}
  <span class="link-words"><small>${new URL(p.url).host}${p.site && ` · ${p.site}`}</small><b>${p.title || tr('Picture')}</b>${p.about && html`<span>${p.about}</span>`}</span></a>`)}</div>`;
}
