// Where pictures stand in the text of a forum post.
import assert from 'node:assert/strict';
import test from 'node:test';
import { addSpots, cleanPlaces, settle, spot, takeSpots } from '../client/js/places.js';

const [A, B] = [spot(0), spot(1)];

test('pictures keep their place when a text is taken apart and put together', () => {
  const text = `One ${A}two\n\n${B}three`, { text: plain, at } = takeSpots(text);
  assert.equal(plain, 'One two\n\nthree');
  assert.equal(addSpots(plain, [{ at: at[0] }, { at: at[1] }]), text);
  assert.deepEqual(takeSpots(`\n${A}\n${B}\n`), { text: '', at: { 0: 0, 1: 0 } });
  assert.equal(addSpots('ab', [{ at: 9 }, { at: 0 }]), `${B}ab${A}`, 'in any order, and never outside of the text');
});

test('a picture never breaks the formatting around it', () => {
  for (const [from, to] of [[`${A}> quote`, `> ${A}quote`], [`x\n${A}- item`, `x\n- ${A}item`], [`${A}# Title`, `# ${A}Title`], [`\`a${A}b\` c`, `\`ab\`${A} c`], [`https://a.b/${A}c d`, `https://a.b/c${A} d`],
    [`\`\`\`\nco${A}de\n\`\`\``, `\`\`\`\ncode\n\`\`\`${A}`], [`<@12${A}3> hi`, `<@123>${A} hi`], [`*${A}*bold**`, `${A}**bold**`], [`[la${A}bel](https://a.b) x`, `[label](https://a.b)${A} x`], [`**bo${A}ld**`, `**bo${A}ld**`]]) assert.equal(settle(from), to, JSON.stringify(from));
});

test('only sensible places are taken from a post', () => {
  const files = [{ id: '1', mime: 'image/png' }, { id: '2', mime: 'application/zip' }], good = { file: '1', at: 0, side: 'left', width: 40 }, clean = (list) => cleanPlaces(list, files, 'text', (f) => f.mime === 'image/png');
  assert.deepEqual(clean([{ ...good, extra: 'x' }]), [good]);
  assert.deepEqual(clean([good, good]), [good], 'each picture once');
  for (const bad of [{ file: '2' }, { file: '3' }, { at: 5 }, { at: -1 }, { at: 0.5 }, { side: 'top' }, { width: 5 }, { width: 101 }, { width: '40' }]) assert.deepEqual(clean([{ ...good, ...bad }]), [], JSON.stringify(bad));
  assert.deepEqual([clean('x'), clean([null])], [[], []]);
});
