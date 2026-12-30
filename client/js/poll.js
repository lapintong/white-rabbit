// Polls: the dialog that makes one, and the card that shows one. The question and the answers are sealed inside the message.
// The server only counts codes and tells everyone the totals. What this person chose is kept on this device, with the receipt that
// lets it change the vote later.
import { tr } from './i18n.js';
import { api, attempt, state, toast, update } from './store.js';
import { Dialog, Field, Form, Icon, IconButton, closeModal, confirm, fullTime, html, openModal, percent, useEffect, useState, when } from './ui.js';
import { P } from './perms.js';

const code = (bytes) => { let s = ''; for (const b of crypto.getRandomValues(new Uint8Array(bytes))) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, ''); };
export const canPoll = (c) => !!c.guildId && (c.perms & P.POLLS) !== 0 && state.info?.api >= 5;

/* ---------- making one ---------- */

const ENDS = [[0, () => tr('Never')], [1, () => tr('In 1 hour')], [8, () => tr('In 8 hours')], [24, () => tr('In 1 day')], [72, () => tr('In 3 days')], [168, () => tr('In 1 week')], [336, () => tr('In 2 weeks')]];
function PollDialog({ draft, onDone }) {
  const [options, setOptions] = useState(draft?.options.map((o) => o.text) ?? ['', '']);
  const write = (i, text) => setOptions(options.map((o, k) => (k === i ? text : o)));
  const done = (f) => {
    const texts = options.map((o) => o.trim()).filter(Boolean);
    if (texts.length < 2) throw new Error(tr('A poll needs at least two answers.'));
    if (new Set(texts.map((t) => t.toLowerCase())).size < texts.length) throw new Error(tr('Two answers are the same.'));
    onDone({ question: f.get('question').trim(), options: texts.map((text) => ({ id: code(9), text })), multiple: !!f.get('multiple'), hours: Number(f.get('hours')) });
    closeModal();
  };
  return html`<${Dialog} title="Poll"><${Form} action=${draft ? tr('Save') : tr('Add to message')} onSubmit=${async (f) => done(f)}>
    <${Field} label="Question" name="question" required maxlength="200" autofocus autocomplete="off" defaultValue=${draft?.question} />
    <fieldset class="answers"><legend>Answers</legend>${options.map((o, i) => html`<div key=${i}><input type="text" maxlength="100" autocomplete="off" aria-label=${tr`Answer ${i + 1}`} placeholder=${tr`Answer ${i + 1}`} value=${o} onInput=${(e) => write(i, e.target.value)} />
      <${IconButton} icon="x" size=${16} label=${tr`Remove answer ${i + 1}`} disabled=${options.length < 3} onClick=${() => setOptions(options.filter((_, k) => k !== i))} /></div>`)}
      <button type="button" class="btn quiet" disabled=${options.length >= 10} onClick=${() => setOptions([...options, ''])}><${Icon} name="plus" size=${16} /> Add an answer</button></fieldset>
    <label class="toggle"><span>People can choose several answers</span><input type="checkbox" role="switch" name="multiple" defaultChecked=${draft?.multiple} /></label>
    <${Field} label="Closes"><select name="hours">${ENDS.map(([h, say]) => html`<option value=${h} selected=${h === (draft?.hours ?? 0)}>${say()}</option>`)}</select><//>
    <p class="muted">Everyone who can read this can vote. Only totals are shown, never who chose what. The question and the answers are encrypted like any message.</p><//><//>`;
}
/** Polls that belong to messages still being written, by the place they are written in. */
const drafts = new Map();
export const draftPoll = (key) => drafts.get(key);
export const dropPoll = (key) => { drafts.delete(key); update(); };
export const writePoll = (key) => openModal(PollDialog, { draft: drafts.get(key), onDone: (poll) => { drafts.set(key, poll); update(); } });
export const PendingPoll = ({ at }) => { const p = drafts.get(at); return p && html`<div class="pending-poll"><${Icon} name="poll" size=${18} /><button type="button" class="link" onClick=${() => writePoll(at)}>${p.question}</button><small>${tr`${p.options.length} answers`}</small><${IconButton} icon="x" size=${15} label="Remove the poll" onClick=${() => dropPoll(at)} /></div>`; };
/** The two halves of a poll: what is sealed inside the message, and what the server needs to count. */
export const inMessage = (p) => p && { poll: { question: p.question, options: p.options, multiple: p.multiple } };
export const forServer = (p) => p && { poll: { options: p.options.map((o) => o.id), multiple: p.multiple, hours: p.hours } };

/* ---------- showing one ---------- */

const ballots = () => JSON.parse(localStorage.getItem('ballots') ?? '{}');
function keepBallot(id, ballot) {
  const { [id]: _, ...rest } = ballots(), list = Object.entries(rest).slice(-499);
  localStorage.setItem('ballots', JSON.stringify(Object.fromEntries(ballot ? [...list, [id, ballot]] : list)));
}
export function PollCard({ m, c, readonly }) {
  const { ask, poll } = m, url = `/channels/${m.channelId}/messages/${m.id}`, [mine, setMine] = useState(() => ballots()[m.id]), [elsewhere, setElsewhere] = useState(false), [busy, setBusy] = useState(false), [, tick] = useState(0);
  const left = poll?.ends ? poll.ends - Date.now() : null, closed = !poll || poll.closed || (left !== null && left <= 0), chosen = mine?.choices ?? [];
  useEffect(() => { if (!mine && !readonly && !closed) api('GET', `${url}/poll`).then((r) => setElsewhere(r.voted), () => {}); }, [m.id]);
  useEffect(() => { if (left > 0 && left < 2 ** 31) { const t = setTimeout(() => tick((n) => n + 1), left + 50); return () => clearTimeout(t); } }, [poll?.ends]);
  const vote = async (id) => {
    if (busy) return;
    const choices = chosen.includes(id) ? chosen.filter((x) => x !== id) : ask.multiple ? [...chosen, id] : [id], ballot = { receipt: mine?.receipt ?? code(32), choices };
    setBusy(true);
    keepBallot(m.id, ballot); // first, because a vote without its receipt can't be changed any more
    try {
      await api('PUT', `${url}/vote`, ballot);
      if (!choices.length) keepBallot(m.id, null);
      setMine(choices.length ? ballot : undefined);
    } catch (e) {
      if (e.status) keepBallot(m.id, mine); else setMine(ballot);
      if (e.status === 409) { keepBallot(m.id, null); setMine(undefined); setElsewhere(true); }
      toast(e.message, true);
    }
    setBusy(false);
  };
  const people = poll?.people ?? 0, most = Math.max(0, ...Object.values(poll?.totals ?? {})), off = readonly || closed || elsewhere;
  const mayClose = !readonly && !closed && c && (m.author.id === state.me.id || (c.perms & P.MANAGE_MESSAGES) !== 0);
  return html`<div class="poll" role="group" aria-label=${ask.question}><b>${ask.question}</b>
    <ul>${ask.options.map((o) => { const n = poll?.totals[o.id] ?? 0, on = chosen.includes(o.id), part = people ? n / people : 0; return html`<li key=${o.id}><button type="button" role=${ask.multiple ? 'checkbox' : 'radio'} aria-checked=${on} disabled=${off} class=${n && n === most ? 'most' : ''} style=${{ '--part': part }} onClick=${() => vote(o.id)}>
      <i class=${ask.multiple ? 'square' : ''}>${on && html`<${Icon} name="check" size=${13} />`}</i><span>${o.text}</span><small>${n}</small><em>${percent(part)}</em></button></li>`; })}</ul>
    <p>${people === 1 ? tr('1 person voted') : tr`${people} people voted`}${ask.multiple && !closed && html`<span>Several answers possible</span>`}${!poll ? html`<span>The votes are missing</span>` : closed ? html`<span>Closed</span>` : poll.ends && html`<span title=${fullTime(poll.ends)}>${tr`Closes ${when(poll.ends)}`}</span>`}
      ${elsewhere && !closed && html`<span>You voted on another device. Only that one can change it.</span>`}
      ${mayClose && html`<button type="button" class="link" onClick=${() => confirm({ title: tr('Close this poll?'), text: tr('Nobody can vote or change a vote any more.'), action: tr('Close poll'), onYes: () => attempt(api('POST', `${url}/poll/close`)) })}>Close poll</button>`}</p></div>`;
}
