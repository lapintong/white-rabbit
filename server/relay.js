// The call relay runs in a thread of its own, so a busy call never slows down messages.
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { config } from './config.js';
import { near } from './lan.js';

const open = new Map(); // username -> { username, credential, call }
let worker = null, up = false, stopped = false, answered;
/** Settles once the relay works or is known not to, so nobody is told that calls don't work while it is still starting. */
export const relayAnswered = new Promise((r) => (answered = r));

export function startRelay() {
  if (!config.stunPort) { answered(); return () => {}; }
  const run = () => {
    worker = new Worker(new URL('relay-worker.js', import.meta.url), { workerData: { port: config.stunPort } });
    worker.on('message', ({ ready, failed }) => {
      up = !!ready;
      answered();
      if (failed) console.warn(`Calls won't work: UDP port ${config.stunPort} is unavailable (${failed}).`);
    });
    worker.on('error', (e) => console.error('The call relay stopped and starts again:', e));
    worker.on('exit', () => { up = false; worker = null; answered(); if (!stopped) setTimeout(() => stopped || run(), 1000); });
    for (const start of open.values()) worker.postMessage({ start });
  };
  run();
  return () => { stopped = true; worker?.terminate(); };
}
export const relayUp = () => up;

/** Access for one person to one call. It ends when they leave. */
export function openRelay(call) {
  const start = { username: crypto.randomBytes(12).toString('base64url'), credential: crypto.randomBytes(24).toString('base64url'), call };
  open.set(start.username, start);
  worker?.postMessage({ start });
  return { username: start.username, credential: start.credential, near: near() }; // browsers on this computer don't accept the relay's answers under the name localhost
}
export function closeRelay(username) {
  open.delete(username);
  worker?.postMessage({ end: username });
}
