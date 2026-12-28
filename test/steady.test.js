import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCALES, adjust, screenBitrate, steady } from '../client/js/steady.js';
import { recommend } from '../client/js/speed.js';

const good = { source: 60, fps: 60, height: 1440, limited: 'none' }, jerky = { source: 60, fps: 20, height: 1440, limited: 'bandwidth' };
const run = (s, x, seconds) => { for (let i = 0; i < seconds; i++) adjust(s, x); return s.at; };

test('the picture shrinks when frames go missing, and grows back in calm', () => {
  const s = steady();
  assert.equal(run(s, good, 30), 0);
  assert.equal(run(s, jerky, 1), 0, 'one bad second is not enough');
  assert.equal(run(s, jerky, 1), 1, 'two are');
  assert.equal(run(s, good, 11), 1);
  assert.equal(run(s, good, 2), 0);
});
test('it waits longer after each failed try', () => {
  const s = steady();
  run(s, jerky, 2);
  run(s, good, 13);
  run(s, jerky, 2);
  assert.equal(s.at, 1);
  assert.equal(run(s, good, 20), 1);
  assert.equal(run(s, good, 6), 0);
});
test('a still screen, or one that nothing holds back, is left alone', () => {
  assert.equal(run(steady(), { ...jerky, source: 3, fps: 0 }, 60), 0);
  assert.equal(run(steady(), { ...jerky, limited: 'none' }, 60), 0);
});
test('it stops at a size that can still be followed', () => {
  assert.ok(1440 / SCALES[run(steady(), jerky, 100)] >= 360);
  assert.ok(720 / SCALES[run(steady(), { ...jerky, height: 720 }, 100)] >= 360);
  assert.equal(run(steady(), { ...jerky, height: 720, sent: 360 }, 100), 0, 'the browser has shrunk it already');
});
test('a processor that is too busy gets an easier codec', () => {
  const s = steady();
  run(s, { ...good, limited: 'cpu' }, 3);
  assert.equal(s.cheap, false);
  run(s, { ...good, limited: 'cpu' }, 1);
  assert.equal(s.cheap, true);
});

const chips = ['2160/60', '1440/60', '1080/60', '720/60'];
test('the speed test recommends what fits', () => {
  const at = (up, down, o) => { const { height, fps, tight } = recommend({ up, down }, { viewers: 1, chips, screen: 1440, ...o }); return `${height}/${fps}${tight ? ' tight' : ''}`; };
  assert.equal(at(100, 100), '1440/60');
  assert.equal(at(100, 100, { screen: 2160 }), '2160/60');
  assert.equal(at(100, 100, { top: 1080, topRate: 30 }), '1080/30');
  assert.equal(at(20, 100), '1080/60');
  assert.equal(at(100, 100, { viewers: 5 }), '1080/60');
  assert.equal(at(100, 20), '1080/60', 'the server has to pass it on');
  assert.equal(at(100, 20, { direct: true }), '1440/60', 'unless the stream goes directly');
  assert.equal(at(100, 100, { chips: [] }), '720/60', 'a processor alone manages less');
  assert.equal(at(100, 100, { style: 'detail' }), '1080/30');
  assert.equal(at(100, 100, { style: 'detail', chips: ['1440/30'] }), '1440/30');
  assert.equal(at(1, 1), '720/15 tight');
  for (const up of [5, 10, 40]) { const r = recommend({ up, down: 1000 }, { viewers: 1, chips }); assert.ok(screenBitrate({ ...r, style: 'motion' }) <= up * 0.7e6); }
});
