// Message formatting. Builds elements directly and never passes message text through innerHTML.
import { isPlace } from './perms.js';
import { tr } from './i18n.js';
import { h, useState } from '../vendor/preact.js';
import { findChannel, go, nameIn, state } from './store.js';
import { openProfile } from './members.js';
import { lookIn } from './look.js';
import { atSpots, hasSpot, settle, spotIn } from './places.js';

const INLINE = /\\([\\*_~`|<>#:@-])|(`+)(.+?)\2(?!`)|\*\*(.+?)\*\*(?!\*)|__(.+?)__(?!_)|~~(.+?)~~|\|\|(.+?)\|\||\*([^*\s](?:[^*]*[^*\s])?)\*|(?<![\p{L}\p{N}])_([^_\s](?:[^_]*[^_\s])?)_(?![\p{L}\p{N}])|<@(\d+)>|<@&(\d+)>|<#(\d+)>|<:(\w+):([\w-]+)>|(?<!\S)(@everyone|@here)\b|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)/gsu;

function Spoiler({ children }) {
  const [open, setOpen] = useState(false);
  return open ? h('span', { class: 'spoiler open' }, children)
    : h('button', { type: 'button', class: 'spoiler', 'aria-label': tr('Show spoiler'), onClick: () => setOpen(true) }, h('span', { 'aria-hidden': true }, children));
}
const link = (url, label) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', title: url }, label);
export const customEmoji = (name, id, big) => h('img', { class: `emoji ${big ? 'big' : ''}`, src: `/files/${id}`, alt: `:${name}:`, title: `:${name}:` });

/** An address without the punctuation that follows it in a sentence. */
const bare = (url) => { const tail = /[.,;:!?'")\]]*$/.exec(url)[0]; return tail && !(tail.includes(')') && url.includes('(')) ? url.slice(0, -tail.length) : url; };
/** The links that a text shows, in order. Those in code or behind a spoiler don't count. */
export function linksIn(text) {
  const inside = (part) => [...part.matchAll(INLINE)].flatMap(([, , , , bold, under, strike, , it1, it2, , , , , , , , labelUrl, url]) => (labelUrl ? [labelUrl] : url ? [bare(url)] : inside(bold || under || strike || it1 || it2 || '')));
  return text.split(CODE).flatMap((part, i) => (i % 2 ? [] : inside(part)));
}

function inline(text, ctx) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    last = m.index + m[0].length;
    const [all, esc, , code, bold, under, strike, spoiler, it1, it2, user, role, chan, eName, eId, every, label, labelUrl, url] = m;
    if (esc) out.push(esc);
    else if (code) out.push(h('code', null, code.trim() || code));
    else if (bold) out.push(h('strong', null, inline(bold, ctx)));
    else if (under) out.push(h('u', null, inline(under, ctx)));
    else if (strike) out.push(h('s', null, inline(strike, ctx)));
    else if (spoiler) out.push(h(Spoiler, null, inline(spoiler, ctx)));
    else if (it1 || it2) out.push(h('em', null, inline(it1 || it2, ctx)));
    else if (user) {
      const u = state.users.get(user);
      out.push(h('button', { type: 'button', 'data-user': user, class: `mention ${user === state.me.id ? 'me' : ''}`, onClick: (e) => u && openProfile(e, u, ctx.guild) }, `@${u ? nameIn(ctx.guild, u) : tr('unknown')}`));
    } else if (role) {
      const r = ctx.guild?.roles.find((x) => x.id === role);
      out.push(h('span', { class: 'mention', style: r?.color ? { color: r.color } : null }, `@${r?.name ?? tr('deleted role')}`));
    } else if (chan) {
      const c = findChannel(chan);
      out.push(c ? h('button', { type: 'button', class: 'mention', onClick: () => go(c.guildId, c.id) }, `#${c.name}`) : tr`#unknown`);
    } else if (eId) out.push(customEmoji(eName, eId, ctx.big));
    else if (every) out.push(ctx.everyone ? h('span', { class: 'mention me' }, every) : every);
    else if (label) out.push(link(labelUrl, label));
    else if (url) {
      const clean = bare(url);
      out.push(link(clean, clean), url.slice(clean.length));
    } else out.push(all);
  }
  if (last < text.length) out.push(text.slice(last));
  return ctx.picture ? out.flatMap((x) => (typeof x === 'string' && hasSpot.test(x) ? x.split(atSpots).filter(Boolean).map((part) => (hasSpot.test(part) ? ctx.picture(spotIn(part)) : part)) : [x])) : out;
}

function blocks(text, ctx) {
  const out = [], lines = text.split('\n');
  let para = [];
  const flush = () => { if (para.length) out.push(h('p', null, inline(para.join('\n'), ctx))); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const take = (re) => { const got = []; while (i < lines.length && re.test(lines[i])) got.push(lines[i++].replace(re, '')); i--; return got; };
    const head = /^(#{1,3}) +(.+)/.exec(lines[i]);
    if (head) { flush(); out.push(h('p', { class: `h${head[1].length}`, role: 'heading', 'aria-level': head[1].length + 2 }, inline(head[2], ctx))); }
    else if (/^> ?/.test(lines[i])) { flush(); out.push(h('blockquote', null, blocks(take(/^> ?/).join('\n'), { ...ctx, depth: (ctx.depth ?? 0) + 1 }))); }
    else if (/^[-*] +\S/.test(lines[i])) { flush(); out.push(h('ul', null, take(/^[-*] +(?=\S)/).map((l) => h('li', null, inline(l, ctx))))); }
    else if (/^\d{1,4}[.)] +\S/.test(lines[i])) {
      flush();
      const start = parseInt(lines[i]);
      out.push(h('ol', { start }, take(/^\d{1,4}[.)] +(?=\S)/).map((l) => h('li', null, inline(l, ctx)))));
    } else para.push(lines[i]);
  }
  flush();
  return out;
}

const CODE = /```(?:[\w+#-]*\n)?([\s\S]+?)```/;
const ONLY_EMOJI = /^(?:\s*(?:\p{RGI_Emoji}|<:\w+:[\w\-]+>)){1,12}\s*$/v;

/** `picture` draws the pictures that stand in the text, see places.js. */
export function Markdown({ text, guild, everyone, picture }) {
  if (picture) text = settle(text);
  if (ONLY_EMOJI.test(text)) return h('div', { class: 'md jumbo' }, inline(text, { guild, big: true }));
  // Odd parts are code blocks.
  const parts = text.split(CODE);
  return h('div', { class: `md ${picture ? 'placed' : ''}` }, parts.map((part, i) => (i % 2 ? h('pre', null, h('code', null, part.replace(/\n$/, ''))) : part.trim() && blocks(part.replace(/^\n|\n$/g, ''), { guild, everyone, picture }))));
}

/** One-line preview without formatting, for replies and notifications. */
export const plain = (text, guild) => (lookIn(text) ? tr`Look: ${lookIn(text).name}` : text)
  .replace(/<@(\d+)>/g, (_, id) => `@${state.users.has(id) ? nameIn(guild, state.users.get(id)) : tr('unknown')}`)
  .replace(/<@&(\d+)>/g, (_, id) => `@${guild?.roles.find((r) => r.id === id)?.name ?? tr('role')}`)
  .replace(/<#(\d+)>/g, (_, id) => `#${findChannel(id)?.name ?? tr('unknown')}`)
  .replace(/<:(\w+):[\w-]+>/g, ':$1:').replace(/\|\|.+?\|\|/gs, '▒▒▒').replace(/```(\w*\n)?|\*\*|__|~~|`/g, '').replace(/\s+/g, ' ');

/** A message in one line, where it is only mentioned. */
export const said = (m, guild) => plain(m.content, guild) || m.ask?.question || '';

/* ---------- between what people type and what is stored ---------- */

export function encode(text, guild, emojiBySlug) {
  const roles = [...(guild?.roles ?? [])].filter((r) => r.id !== guild.id).sort((a, b) => b.name.length - a.name.length);
  const people = new Map((guild ? guild.members.map((m) => m.user) : findChannel(state.channelId)?.recipients ?? []).map((u) => [u.username, u.id]));
  return text.split(/(```[\s\S]*?```|`[^`]*`)/).map((part, i) => {
    if (i % 2) return part;
    for (const r of roles) part = part.replaceAll(`@${r.name}`, `<@&${r.id}>`);
    return part
      .replace(/(?<![\w<])@([a-zA-Z0-9_.]{2,32})/g, (all, name) => {
        const base = people.has(name.toLowerCase()) ? name : name.replace(/\.+$/, '');
        const id = people.get(base.toLowerCase());
        return id ? `<@${id}>${name.slice(base.length)}` : all;
      })
      .replace(/(?<![\w&<])#([\p{L}\p{N}_-]+)/gu, (all, name) => { const c = guild?.channels.find((x) => isPlace(x) && x.name === name); return c ? `<#${c.id}>` : all; })
      .replace(/(?<![\w<]):(\w{2,}):/g, (all, name) => {
        for (const g of [guild, ...state.guilds.values()]) { const e = g?.emojis.find((x) => x.name === name); if (e) return `<:${e.name}:${e.id}>`; }
        return emojiBySlug?.get(name) ?? all;
      });
  }).join('');
}
export const decode = (text, guild) => text
  .replace(/<@(\d+)>/g, (all, id) => (state.users.has(id) ? `@${state.users.get(id).username}` : all))
  .replace(/<@&(\d+)>/g, (all, id) => { const r = guild?.roles.find((x) => x.id === id); return r ? `@${r.name}` : all; })
  .replace(/<#(\d+)>/g, (all, id) => { const c = findChannel(id); return c ? `#${c.name}` : all; })
  .replace(/<:(\w+):[\w-]+>/g, ':$1:');
