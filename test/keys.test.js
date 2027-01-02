// Keyboard shortcuts: naming, conflicts and what is kept of saved choices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, MAC, accelerator, allBound, bound, checkedKeys, keyOf, parts, problem } from '../client/js/keys.js';

const press = (code, key, mods = '') => keyOf({ code, key, ctrlKey: mods.includes('c'), altKey: mods.includes('a'), shiftKey: mods.includes('s'), metaKey: mods.includes('m') });

test('combinations are named by what stands on the keyboard', () => {
  assert.equal(press('F9', 'F9', 'cs'), 'Ctrl+Shift+F9');
  assert.equal(press('KeyQ', 'a', 'c'), 'Ctrl+A', 'a French keyboard has A where others have Q');
  assert.equal(press('Digit1', '&', 'a'), 'Alt+1', 'and needs Shift for its digits');
  assert.equal(press('KeyK', 'л', 'c'), 'Ctrl+K', 'an alphabet without these letters');
  assert.equal(press('ArrowUp', 'ArrowUp', 'a'), 'Alt+Up');
  assert.equal(press('Numpad4', '4', 'c'), 'Ctrl+Num4');
  assert.equal(press('Equal', '+', 'cs'), 'Ctrl+Shift++');
  assert.equal(press('ControlLeft', 'Control', 'c'), '', 'only Ctrl so far');
  assert.deepEqual(parts('Ctrl+Shift++'), ['Ctrl', 'Shift', '+']);
});

test('keys that type, or that belong to something else, are refused', () => {
  assert.equal(problem('A'), 'plain');
  assert.equal(problem('Shift+A'), 'plain');
  assert.equal(problem(MAC ? 'Cmd+C' : 'Ctrl+C'), 'taken');
  assert.equal(problem('Alt+F4'), 'taken');
  assert.equal(problem('F8'), null);
  for (const { key } of Object.values(DEFAULTS)) { assert.equal(problem(key), null, key); assert.doesNotMatch(key, /Ctrl\+Alt/); }
  const keys = Object.values(DEFAULTS).map((d) => d.key);
  assert.equal(new Set(keys).size, keys.length);
});

test('the system gets names that it knows', () => {
  assert.equal(accelerator('Ctrl+Shift+F9'), 'Control+Shift+F9');
  assert.equal(accelerator('Ctrl++'), 'Control+Plus');
  assert.equal(accelerator('Win+Num4'), 'Super+num4');
});

test('own choices count before the first ones, and broken ones are dropped', () => {
  const own = checkedKeys({ mute: { key: 'F8', everywhere: false }, leave: { key: '' }, cam: { key: 'rm -rf' }, 'sound:5': { key: 'Alt+1' }, '<b>': { key: 'F1' }, open: 7 });
  assert.deepEqual(own, { mute: { key: 'F8', everywhere: false }, leave: { key: '' }, cam: {}, 'sound:5': { key: 'Alt+1' } });
  assert.deepEqual(bound('mute', own), { key: 'F8', everywhere: false });
  assert.equal(allBound(own).some((b) => b.id === 'leave'), false);
  assert.equal(allBound(own).find((b) => b.id === 'sound:5').key, 'Alt+1');
  assert.deepEqual(checkedKeys(null), {});
});
