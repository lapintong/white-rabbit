// A server of its own and people in Chromium, for the browser tests of newer features.
// Set CHROMIUM to a browser's path if Playwright doesn't find one, and SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

/** Runs `steps` with a fresh server. Ends the process with a failure if a step fails or a page reports an error. */
export async function run(name, steps, { env = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `white-rabbit-${name}-`)), shots = process.env.SHOTS, errors = [];
  const callPort = await new Promise((r) => { const s = dgram.createSocket('udp4').bind(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/index.js', import.meta.url))],
    { env: { ...process.env, RATE_LIMITS: 'off', PORT: '0', HOST: '127.0.0.1', DATA_DIR: dir, STUN_PORT: String(callPort), ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  process.on('exit', () => server.kill());
  const setup = await new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /http:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });
  const base = new URL(setup).origin, pages = [];
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chromium' }),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  let step = 'start';
  const t = {
    setup, base, errors, browser, say: (s) => { step = s; console.log('-', s); },
    shot: async (p, file) => { if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: path.join(shots, `${file}.png`) }); } },
    /** Someone with an account, signed in. `at` is a setup or invite link, as a path. */
    person: async (who, at, options = {}) => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write', 'microphone', 'camera'], ...options }), page = await ctx.newPage();
      page.setDefaultTimeout(8000);
      page.on('pageerror', (e) => errors.push(`${who} during "${step}": ${e.stack}`));
      page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/status of (4\d\d)/.test(m.text())) errors.push(`${who} during "${step}": ${m.text()}`); });
      await page.goto(base + at);
      await page.getByLabel('Pseudonym (optional)').fill(who);
      await page.getByRole('button', { name: 'Create account' }).click();
      await page.getByRole('dialog', { name: 'Save your account number' }).getByRole('button', { name: 'Copy' }).click();
      await page.getByRole('button', { name: "I've saved it" }).click();
      pages.push([who, page]);
      return page;
    },
    /** The SuperAdmin of the new server, and the link with which others join. */
    first: async (who) => {
      const page = await t.person(who, new URL(setup).pathname);
      await page.getByRole('tab', { name: 'General', exact: true }).waitFor();
      await t.api(page, 'PATCH', '/staff/settings', { registration: 'invite', newcomerHours: 0 });
      await page.keyboard.press('Escape');
      await page.locator('.composer').waitFor();
      const guild = await t.guildId(page);
      return { page, guild, link: `/invite/${(await t.api(page, 'POST', `/guilds/${guild}/invites`, { hours: 0, maxUses: 0 })).code}` };
    },
    api: (p, ...args) => p.evaluate(async (a) => (await import('/js/store.js')).api(...a), args),
    guildId: (p) => p.evaluate(async () => (await import('/js/store.js')).state.guildId),
    pick: (p, name, role = 'menuitem') => p.getByRole(role, { name, exact: true }),
  };
  try {
    await steps(t);
    assert.deepEqual(errors, []);
    console.log(`${name}: all steps passed`);
  } catch (e) {
    console.error(`failed during "${step}":`, e, errors);
    if (shots) for (const [who, p] of pages) await p.screenshot({ path: path.join(shots, `failed-${who}.png`) }).catch(() => {});
    process.exitCode = 1;
  } finally {
    await browser.close();
    await new Promise((r) => { server.on('exit', r); server.kill(); });
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
