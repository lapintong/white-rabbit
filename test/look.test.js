import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHOICES, TEMPLATES, cleanLook, contrast, lookIn, lookMessage, lookText, readLook, rules, shades } from '../client/js/look.js';

test('the original look leaves the colors of app.css alone', () => {
  for (const mode of ['dark', 'light']) {
    const [shape, colors] = rules(TEMPLATES[0], mode);
    assert.match(shape, /--r: 8px; --r2: 12px; --r3: 14px; --panel: 8px; --u: 1px; --d: 1; --av: 32%;/);
    assert.doesNotMatch(colors, /--(main|side|text|accent|link):/);
  }
});

test('a shared template only brings known settings', () => {
  const evil = 'red; } * { background: url(https://evil.example/)';
  const look = readLook(JSON.stringify({ id: 'classic', name: 'x'.repeat(99), about: evil, light: { ground: evil, panel: '#ABCDEF', accent: 7 }, dark: null, font: evil, round: 1e9, size: '12', layout: evil, messages: 'bubbles', css: evil, __proto__: { polluted: 1 } }));
  assert.equal(look.id, 'own');
  assert.equal(look.name.length, 24);
  assert.equal(look.light.panel, '#abcdef');
  assert.equal(look.light.ground, TEMPLATES[0].light.ground);
  assert.equal(look.round, 32);
  assert.equal(look.size, TEMPLATES[0].size);
  assert.equal(look.messages, 'bubbles');
  assert.ok(!JSON.stringify(look).includes('evil') && !rules(look, 'light').join('').includes('evil'));
  for (const bad of ['', 'nope', '[]', 'null', '3', '{}']) assert.throws(() => readLook(bad), /isn't a White Rabbit template/);
});

test('a template survives being shared', () => {
  for (const t of TEMPLATES) { const { id, about, ...rest } = readLook(lookText(t)), { id: _, about: __, group, ...before } = t; assert.deepEqual(rest, before); }
  for (const t of TEMPLATES) { const { group, ...before } = t; assert.deepEqual(cleanLook(t), before); }
  for (const t of TEMPLATES) { assert.equal(lookIn(lookMessage(t)).name, t.name); assert.ok(lookMessage(t).length < 1000); }
  for (const text of ['hello', '```white-rabbit-look\nnope\n```', '```js\n{}\n```', `${lookMessage(TEMPLATES[1])} more`]) assert.equal(lookIn(text), null);
});

test('text can be read whatever colors someone picks', () => {
  const steps = ['00', '55', '80', 'aa', 'ff'], all = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)));
  for (let i = 0; i < 4000; i++) {
    const c = { ground: all[(i * 7) % 125], panel: all[(i * 31 + Math.floor(i / 125)) % 125], accent: all[(i * 53 + Math.floor(i / 60)) % 125] };
    for (const layout of ['flat', 'float']) {
      const s = shades(c, layout), check = (a, b, least) => assert.ok(contrast(s[a], s[b]) >= least, `${a} on ${b}: ${contrast(s[a], s[b]).toFixed(2)} for ${JSON.stringify(c)}`);
      for (const on of ['--side', '--main']) for (const t of ['--text', '--soft', '--faint', '--link']) check(t, on, 4.4);
      check('--on-own', '--own', 4.4);
    }
  }
});

test('every template uses settings that exist, and has a drawing for them', () => {
  const art = readFileSync(new URL('../client/js/art.js', import.meta.url), 'utf8'), names = readFileSync(new URL('../client/js/lookpanel.js', import.meta.url), 'utf8');
  assert.equal(new Set(TEMPLATES.map((t) => t.id)).size, TEMPLATES.length);
  for (const t of TEMPLATES) for (const [key, allowed] of Object.entries(CHOICES)) assert.ok(allowed.includes(t[key]), `${t.name}: ${key}`);
  for (const background of CHOICES.background) if (background !== 'plain') assert.match(rules({ ...TEMPLATES[1], background }, 'dark')[1], /--wall: url\("data:image\/svg/, background);
  for (const banner of CHOICES.banner) if (!['hills', 'off'].includes(banner)) assert.ok(art.includes(`  ${banner}: (a, b)`), banner);
  for (const v of Object.values(CHOICES).flat()) assert.ok(names.includes(` ${v}: '`), v);
});
