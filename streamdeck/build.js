// Packs the Stream Deck plugin with a ready-made profile for each model. Every key of a profile is empty:
// the app decides what it shows and does, so a changed layout needs no new profile.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), FOLDER = 'app.whiterabbit.deck.sdPlugin';
const { Version } = JSON.parse(fs.readFileSync(path.join(here, FOLDER, 'manifest.json'), 'utf8')); // raise it there when the plugin changes
/** name: [model number, columns, rows, dials]. */
export const MODELS = { 'White Rabbit': ['20GBA9901', 5, 3, 0], 'White Rabbit Mini': ['20GAI9901', 3, 2, 0], 'White Rabbit XL': ['20GAT9901', 8, 4, 0], 'White Rabbit +': ['20GBD9901', 4, 2, 4], 'White Rabbit Neo': ['20GBJ9901', 4, 2, 0], 'White Rabbit + XL': ['20GBX9901', 9, 4, 6] };

/** A zip file. `files` are pairs of a name and its content. The date is always the same, so that the same files give the same zip. */
export function zip(files) {
  const parts = [], list = [];
  let at = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content), small = zlib.deflateRawSync(data), title = Buffer.from(name), head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); head.writeUInt16LE(0x800, 2); head.writeUInt16LE(8, 4); head.writeUInt16LE(0, 6); head.writeUInt16LE(0x5a21, 8); // version, UTF-8 names, deflate, 2025-01-01
    head.writeUInt32LE(zlib.crc32(data), 10); head.writeUInt32LE(small.length, 14); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(title.length, 22);
    const end = Buffer.alloc(14);
    end.writeUInt32LE(at, 10);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), head, title, small);
    list.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, end, title);
    at += 4 + head.length + title.length + small.length;
  }
  const index = Buffer.concat(list), last = Buffer.alloc(22);
  last.write('PK\x05\x06', 'latin1'); last.writeUInt16LE(files.length, 8); last.writeUInt16LE(files.length, 10); last.writeUInt32LE(index.length, 12); last.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, index, last]);
}

const uuid = (seed) => crypto.createHash('sha256').update(seed).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*/, '$1-$2-4$3-8$4-$5');
/** The folder of a page is named after its id, in a notation of the Stream Deck software. */
const folder = (id) => `${`${id.replaceAll('-', '')}000`.match(/.{5}/g).map((s) => parseInt(s, 16).toString(32).padStart(4, '0')).join('').slice(0, 26).toUpperCase().replaceAll('V', 'W').replaceAll('U', 'V')}Z`;
/** A profile as the Stream Deck software exports it. Elgato doesn't document this format. */
export function profile(name) {
  const [model, columns, rows, dials] = MODELS[name], page = uuid(`${name} page`), first = uuid(`${name} first`), root = `${uuid(name).toUpperCase()}.sdProfile`;
  const action = (kind, at) => ({ ActionID: uuid(`${name} ${kind} ${at}`), LinkedTitle: false, Name: `White Rabbit ${kind}`, Plugin: { Name: 'White Rabbit', UUID: 'app.whiterabbit.deck', Version }, Settings: { auto: true }, State: 0, States: [{ ShowTitle: false }], UUID: `app.whiterabbit.deck.${kind}` });
  const grid = (kind, width, height) => Object.fromEntries(Array.from({ length: width * height }, (_, i) => `${i % width},${Math.floor(i / width)}`).map((at) => [at, action(kind, at)]));
  const sheet = (keys, turns) => JSON.stringify({ Controllers: [...(dials ? [{ Actions: turns, Type: 'Encoder' }] : []), { Actions: keys, Type: 'Keypad' }], Icon: '', Name: '' });
  return zip([
    [`${root}/manifest.json`, JSON.stringify({ Device: { Model: model, UUID: '' }, Name: 'White Rabbit', Pages: { Current: page, Default: first, Pages: [page] }, Version: '2.0' })],
    [`${root}/Profiles/${folder(page)}/manifest.json`, sheet(grid('key', columns, rows), grid('dial', dials, 1))],
    [`${root}/Profiles/${folder(first)}/manifest.json`, sheet({}, {})],
  ]);
}
/** All files of the plugin, as pairs of a name and its content. */
export function plugin() {
  const files = fs.readdirSync(path.join(here, FOLDER), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).sort();
  return [...files.map((f) => [`${FOLDER}/${path.relative(path.join(here, FOLDER), f).split(path.sep).join('/')}`, fs.readFileSync(f)]), ...Object.keys(MODELS).map((name) => [`${FOLDER}/profiles/${name}.streamDeckProfile`, profile(name)])];
}
/** Writes the file that the Stream Deck software installs. */
export const build = (to) => fs.writeFileSync(to, zip(plugin()));
if (process.argv[1] === fileURLToPath(import.meta.url)) build(process.argv[2] ?? 'white-rabbit.streamDeckPlugin');
