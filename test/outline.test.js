// The outline of a person in a camera picture: loose pieces go, small holes close, and the slider moves the edge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { limits, tidy } from '../client/js/outline.js';

const W = 256, H = 144;
const scene = (...boxes) => { const m = new Uint8Array(W * H); for (const [x, y, w, h, v] of boxes) for (let j = y; j < y + h; j++) m.fill(v, j * W + x, j * W + x + w); return m; };
const at = (m, x, y) => m[y * W + x];
const body = [80, 30, 90, 114, 255];

test('a loose piece of the room goes, and a raised hand stays', () => {
  const m = tidy(scene(body, [10, 10, 12, 12, 200], [200, 40, 24, 30, 255], [220, 5, 30, 20, 90]), W, H);
  assert.equal(at(m, 15, 15), 0, 'a small piece');
  assert.equal(at(m, 230, 10), 0, 'a large piece that is most likely the room');
  assert.equal(at(m, 210, 50), 255, 'a hand');
  assert.equal(at(m, 100, 100), 255);
});
test('a small hole in the person closes, and the view past an arm stays open', () => {
  const m = tidy(scene(body, [100, 60, 8, 8, 20], [120, 80, 30, 30, 0], [80, 130, 5, 14, 0]), W, H);
  assert.equal(at(m, 103, 63), 255, 'a hole');
  assert.equal(at(m, 130, 90), 0, 'a gap');
  assert.equal(at(m, 82, 140), 0, 'a gap at the edge of the picture');
});
test('soft edges of the person stay as they are, and an empty or full picture is no problem', () => {
  assert.equal(at(tidy(scene(body, [78, 30, 2, 114, 90]), W, H), 79, 60), 90);
  assert.ok(tidy(scene(), W, H).every((v) => v === 0));
  assert.ok(tidy(scene([0, 0, W, H, 255]), W, H).every((v) => v === 255));
});
test('tidying takes a small part of the time between two pictures', () => {
  const m = scene(body), start = performance.now();
  for (let i = 0; i < 50; i++) tidy(m, W, H);
  assert.ok((performance.now() - start) / 50 < 15);
});
test('the slider goes from hiding the room to keeping the person', () => {
  const [low, high] = [limits(0), limits(1)];
  assert.ok(low[0] > high[0] && low[1] > high[1]);
  for (const [from, to] of [low, high, limits()]) assert.ok(from > 0 && to < 1 && to > from);
  assert.deepEqual(limits(undefined), limits(0.2), 'people who never touched it start near hiding the room');
});
