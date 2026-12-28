import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Gate } from '../client/js/gate.js';

const RATE = 48000, BLOCK = 128;
/** Runs a sound of the given loudness (as a peak) through the gate, and returns the loudness of what comes out at the end. */
function run(gate, seconds, peak, tail = 0.1) {
  let sum = 0, n = 0, opened = null;
  const blocks = Math.round(seconds * RATE / BLOCK), from = blocks - tail * RATE / BLOCK;
  for (let b = 0; b < blocks; b++) {
    const x = Float32Array.from({ length: BLOCK }, () => (Math.random() * 2 - 1) * peak), out = new Float32Array(BLOCK);
    gate.process(x, out);
    if (gate.open) opened ??= b * BLOCK / RATE;
    if (b >= from) for (const v of out) { sum += v * v; n++; }
  }
  return { out: Math.sqrt(sum / n), opened };
}

test('voice detection opens for speech, closes after it, and follows the noise of the room', () => {
  const g = new Gate(RATE);
  run(g, 3, 0.003); // a quiet room
  assert.equal(run(g, 1, 0.003).out, 0);
  const speech = run(g, 1, 0.3);
  assert.ok(speech.opened < 0.02 && speech.out > 0.15, 'the start of a word gets through');
  assert.equal(run(g, 1, 0.003).out, 0);
  run(g, 6, 0.012); // a fan starts
  assert.equal(run(g, 1, 0.012).out, 0, 'steady noise is learned');
  assert.ok(run(g, 1, 0.3).out > 0.15);
});
test('a long speech is not mistaken for noise', () => {
  const g = new Gate(RATE);
  run(g, 60, 0.2);
  assert.ok(run(g, 1, 0.2).out > 0.1);
});
test('sensitivity set by hand', () => {
  const g = new Gate(RATE);
  g.set({ auto: false, sense: -20 });
  assert.equal(run(g, 1, 0.05).out, 0);
  assert.ok(run(g, 1, 0.5).out > 0.2);
  g.set({ sense: -100 });
  assert.ok(run(g, 1, 0.0001).out > 0, 'the lowest setting lets everything through');
});
test('push to talk only sends while the key is held, and a moment after', () => {
  const g = new Gate(RATE);
  g.set({ mode: 'push', delay: 0.5 });
  assert.equal(run(g, 1, 0.8).out, 0);
  g.set({ held: true });
  assert.ok(run(g, 0.5, 0.5).out > 0.2);
  g.set({ held: false });
  assert.ok(run(g, 0.4, 0.5).out > 0.2);
  assert.equal(run(g, 0.5, 0.5).out, 0);
});
test('volume, without going over the top', () => {
  const g = new Gate(RATE);
  g.set({ mode: 'push', held: true, volume: 2 });
  const normal = 0.2 / Math.sqrt(3);
  assert.ok(Math.abs(run(g, 1, 0.2).out - normal * 2) < 0.02);
  const out = new Float32Array(BLOCK);
  for (let i = 0; i < 20; i++) g.process(new Float32Array(BLOCK).fill(1), out);
  assert.ok(out.every((x) => x > 0.9 && x <= 1));
  g.set({ volume: 0 });
  run(g, 0.1, 0.5);
  assert.equal(run(g, 0.5, 0.5).out, 0);
});

test('an even loudness raises a quiet voice and lowers a loud one', () => {
  for (const peak of [0.02, 0.6]) {
    const g = new Gate(RATE);
    g.set({ even: true });
    run(g, 0.5, 0);
    const { out } = run(g, 4, peak, 0.5), plain = peak / Math.sqrt(3);
    assert.ok(peak < 0.1 ? out > plain * 3 : out < plain * 0.5, `${plain} became ${out}`);
  }
});

test('a TV behind the user stays out when quieter voices are ignored', () => {
  const g = new Gate(RATE);
  g.set({ near: true });
  run(g, 1, 0.0002);
  assert.ok(run(g, 3, 0.2).opened < 0.05);
  run(g, 1, 0.0002);
  assert.equal(run(g, 10, 0.012).opened, null, 'about 24 decibels quieter');
  assert.ok(run(g, 1, 0.05).opened < 0.05, 'speaking a bit more softly still works');
  run(g, 1, 0.0002);
  let heard = false;
  for (let i = 0; i < 120 && !heard; i++) { heard = run(g, 0.5, 0.012).opened !== null; run(g, 0.7, 0.0002); }
  assert.ok(heard, 'after a while, a soft voice counts again');
  g.set({ near: false });
  run(g, 1, 0.0002);
  assert.ok(run(g, 1, 0.012).opened < 0.05, 'without the option it is heard right away');
});
