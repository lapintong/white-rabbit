// Camera backgrounds in Chromium, with a drawn person in a drawn room: how much of the room shows, and the slider for it. Part of: npm run test:e2e
// Set CHROMIUM to a browser's path if Playwright doesn't find one, and SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-camera-')), shots = process.env.SHOTS;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/index.js', import.meta.url))],
  { env: { ...process.env, RATE_LIMITS: 'off', PORT: '0', HOST: '127.0.0.1', DATA_DIR: dir, STUN_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const setup = await new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /http:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });
const base = new URL(setup).origin, errors = [];
const browser = await chromium.launch({
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chromium' }),
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-unsafe-swiftshader'],
});
let step = 'start';
const say = (s) => { step = s; console.log('-', s); };

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write', 'microphone', 'camera'] }), page = await ctx.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (e) => errors.push(`during "${step}": ${e.stack}`));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GPU stall|status of (4\d\d)/.test(m.text())) errors.push(`during "${step}": ${m.text()}`); });
  const outside = [];
  page.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(base)) outside.push(r.url()); });
  await page.goto(setup.replace('localhost', new URL(base).hostname));

  say('a drawn person in front of a drawn room');
  /** Puts a drawing in place of the camera, and measures what of the person and the room is left. */
  await page.evaluate(async () => {
    const draw = (w, h, room) => {
      const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d'), s = h / 720, mid = w / 2;
      const shape = (color, path) => { x.fillStyle = color; x.beginPath(); path(); x.fill(); };
      if (room) {
        x.fillStyle = '#9fb59a'; x.fillRect(0, 0, w, h);
        x.fillStyle = '#c8d6c4'; x.fillRect(w * 0.06, h * 0.1, w * 0.2, h * 0.36);
        x.fillStyle = '#6f8a69'; x.fillRect(w * 0.76, h * 0.12, w * 0.16, h * 0.7);
      }
      x.save(); x.translate(mid, 0); x.scale(s, s);
      const skin = x.createRadialGradient(-30, 250, 20, 0, 280, 190);
      skin.addColorStop(0, '#f0c3a2'); skin.addColorStop(1, '#b97f5d');
      shape('#26344f', () => { x.moveTo(-300, 720); x.bezierCurveTo(-290, 520, -180, 500, -70, 470); x.lineTo(70, 470); x.bezierCurveTo(180, 500, 290, 520, 300, 720); });
      shape('#b98563', () => x.roundRect(-52, 380, 104, 120, 30));
      shape('#2c1b12', () => x.ellipse(0, 235, 128, 150, 0, 0, 7));
      shape(skin, () => x.ellipse(0, 275, 104, 138, 0, 0, 7));
      for (const e of [-42, 42]) { shape('#fff', () => x.ellipse(e, 258, 19, 10, 0, 0, 7)); shape('#31211a', () => x.arc(e, 258, 9, 0, 7)); shape('#2c1b12', () => x.roundRect(e - 25, 228, 50, 8, 4)); }
      shape('#a9714f', () => x.ellipse(0, 305, 13, 20, 0, 0, 7));
      shape('#a8484a', () => x.ellipse(0, 352, 36, 10, 0, 0, 7));
      x.restore();
      return c;
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const [w, h] = window.camSize, room = draw(w, h, true), c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d');
      const beat = setInterval(() => x.drawImage(room, 0, 0), 40), stream = c.captureStream(25), [t] = stream.getVideoTracks(), stop = t.stop.bind(t);
      x.drawImage(room, 0, 0);
      t.stop = () => { clearInterval(beat); stop(); };
      return stream;
    };
    window.openCam = (await import('/js/webcam.js')).openCam;
    const pink = Object.assign(document.createElement('canvas'), { width: 64, height: 36 }), p = pink.getContext('2d');
    p.fillStyle = '#ff00ff'; p.fillRect(0, 0, 64, 36);
    window.wanted = (edge) => ({ height: 720, fps: 15, edge, background: { id: 'own-test', type: 'image/png', url: pink.toDataURL() } });
    window.measure = async (cam) => {
      const [w, h] = window.camSize, video = Object.assign(document.createElement('video'), { muted: true, srcObject: cam.stream }), c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d');
      await video.play();
      await new Promise((r) => setTimeout(r, 2500)); // the edge settles over a few pictures
      x.drawImage(video, 0, 0, w, h);
      const shown = x.getImageData(0, 0, w, h).data, truth = draw(w, h, false).getContext('2d').getImageData(0, 0, w, h).data;
      let person = 0, kept = 0, left = 0;
      for (let i = 0; i < shown.length; i += 4) {
        const back = shown[i] > 170 && shown[i + 1] < 90 && shown[i + 2] > 170;
        if (truth[i + 3] > 200) { person++; if (!back) kept++; } else if (truth[i + 3] === 0 && !back) left++;
      }
      video.srcObject = null;
      return { kept: kept / person, room: left / person, picture: c.toDataURL('image/png') };
    };
  });
  const cut = async (size, edges) => {
    const found = await page.evaluate(async ([size, edges]) => {
      window.camSize = size;
      const cam = await window.openCam(window.wanted(edges[0])), all = [];
      for (const e of edges) { await cam.change(window.wanted(e)); all.push(await window.measure(cam)); }
      cam.stop();
      return all;
    }, [size, edges]);
    found.forEach((f, i) => { if (shots) fs.writeFileSync(path.join(shots, `outline-${size.join('x')}-${edges[i] ?? 'start'}.png`), Buffer.from(f.picture.split(',')[1], 'base64')); console.log(`  ${size.join('x')} edge ${edges[i] ?? 'start'}: ${(f.kept * 100).toFixed(1)} % of the person, room ${(f.room * 100).toFixed(1)} %`); });
    return found;
  };
  const [start, hide, keep] = await cut([1280, 720], [undefined, 0, 1]);
  assert.ok(start.kept > 0.96, 'the person stays');
  assert.ok(start.room < 0.03, 'the room is hidden');
  assert.ok(hide.room <= start.room && keep.room >= start.room, 'the slider hides more or less of the room');
  assert.ok(hide.kept <= start.kept && keep.kept >= start.kept, 'the slider keeps less or more of the person');

  say('a picture that is taller than wide');
  const [tall] = await cut([540, 960], [undefined]);
  assert.ok(tall.kept > 0.9 && tall.room < 0.08, 'a phone held upright');

  say('a phone that turns while the camera is on');
  const turned = await page.evaluate(async () => {
    window.camSize = [960, 540];
    const cam = await window.openCam(window.wanted());
    window.camSize = [540, 960];
    await cam.change({ ...window.wanted(), fps: 14 });
    const { kept, room } = await window.measure(cam);
    cam.stop();
    return { kept, room };
  });
  assert.ok(turned.kept > 0.9 && turned.room < 0.08, JSON.stringify(turned));
  assert.deepEqual(outside, [], 'finding the person contacts nobody');

  say('the slider in the settings');
  await page.getByLabel('Pseudonym (optional)').fill('Ada Moreau');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('dialog', { name: 'Save your account number' }).getByRole('button', { name: 'Copy' }).click();
  await page.getByRole('button', { name: "I've saved it" }).click();
  await page.getByRole('tab', { name: 'General', exact: true }).waitFor();
  while (await page.locator('dialog').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); }
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Video' }).click();
  const slider = page.getByRole('slider', { name: 'Edge around you' });
  assert.equal(await slider.count(), 0, 'only with a background');
  await page.locator('.back', { hasText: 'Blur' }).first().click();
  assert.equal(await slider.inputValue(), '0.2');
  await slider.fill('0.6');
  await slider.scrollIntoViewIfNeeded();
  if (shots) await page.screenshot({ path: path.join(shots, 'outline-slider.png') });
  await page.getByRole('button', { name: 'Save and close' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(async () => (await import('/js/store.js')).prefs.cam.edge), 0.6);

  assert.deepEqual(errors, []);
  console.log('Camera backgrounds work.');
} catch (e) {
  console.error(`Failed during "${step}".`, errors);
  throw e;
} finally {
  await browser.close();
  server.kill();
  await new Promise((r) => server.once('exit', r));
  fs.rmSync(dir, { recursive: true, force: true });
}
