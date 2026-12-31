// Lets the servers start together with the computer, without administrator rights and with nothing left behind when it is switched off.
//   Windows: an entry in the list of programs that start when this person signs in.
//   Mac:     a launch agent, which also starts when this person signs in.
//   Linux:   a systemd service, which starts with the computer. Without systemd, an entry that starts when this person signs in.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile), works = (...args) => exec(...args, { timeout: 30_000, windowsHide: true }).then(({ stdout }) => stdout || 'yes', () => null);
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const has = (file) => fs.existsSync(file);

const xml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** For systemd, where % and $ mean something. */
const unitWord = (s) => `"${s.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%').replaceAll('$', '$$$$')}"`;
/** For the Exec line of a desktop entry, which is unquoted twice. */
const entryWord = (s) => `"${s.replace(/["`$\\]/g, '\\$&').replaceAll('\\', '\\\\').replaceAll('%', '%%')}"`;

/** One way to start for each kind of system: { how: 'boot' | 'login', on(), off(), is() }. */
export function ways(program, script, root, { home = os.homedir(), platform = process.platform, admin = process.getuid?.() === 0, config = process.env.XDG_CONFIG_HOME || path.join(home, '.config') } = {}) {
  // Two folders with servers on one computer each get an entry of their own.
  const name = `white-rabbit-server-${crypto.createHash('sha256').update(root).digest('hex').slice(0, 8)}`, args = [program, script, 'start'];
  if (platform === 'win32') {
    const line = `"${program}" "${script}" start`;
    return { how: 'login', name, line, is: async () => ((await works('reg', ['query', RUN, '/v', name])) ?? '').includes(script), on: () => exec('reg', ['add', RUN, '/v', name, '/t', 'REG_SZ', '/d', line, '/f'], { windowsHide: true }), off: () => works('reg', ['delete', RUN, '/v', name, '/f']) };
  }
  if (platform === 'darwin') {
    const file = path.join(home, 'Library', 'LaunchAgents', `app.${name}.plist`);
    return { how: 'login', name, file, is: async () => has(file), off: async () => fs.rmSync(file, { force: true }), on: async () => put(file, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>app.${name}</string>
  <key>ProgramArguments</key><array>${args.map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>WorkingDirectory</key><string>${xml(root)}</string>
  <key>RunAtLoad</key><true/>
</dict></plist>
`) };
  }
  if (platform !== 'linux') return null;
  const unit = path.join(admin ? '/etc/systemd/system' : path.join(config, 'systemd', 'user'), `${name}.service`), entry = path.join(config, 'autostart', `${name}.desktop`);
  const systemctl = (...a) => exec('systemctl', [...(admin ? [] : ['--user']), ...a], { timeout: 30_000 });
  return {
    how: 'boot', name, unit, entry, is: async () => has(unit) || has(entry),
    async on() {
      if (await works('systemctl', [...(admin ? [] : ['--user']), 'show-environment'])) {
        put(unit, `[Unit]
Description=White Rabbit server
${admin ? 'After=network-online.target\nWants=network-online.target\n' : ''}StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
ExecStart=${args.map(unitWord).join(' ')}
WorkingDirectory=${root.replaceAll('%', '%%')}
Restart=on-failure
RestartSec=10
TimeoutStopSec=30

[Install]
WantedBy=${admin ? 'multi-user' : 'default'}.target
`);
        try {
          await systemctl('daemon-reload');
          await systemctl('enable', `${name}.service`);
          // Without this, the person's own services only run while they are signed in.
          if (admin || has(path.join('/var/lib/systemd/linger', os.userInfo().username))) return 'boot';
          return (await works('loginctl', ['enable-linger'])) ? 'boot linger' : 'login';
        } catch { fs.rmSync(unit, { force: true }); }
      }
      put(entry, `[Desktop Entry]\nType=Application\nName=White Rabbit server\nExec=${args.map(entryWord).join(' ')}\nPath=${root.replaceAll('\\', '\\\\')}\nTerminal=false\n`);
      return 'login';
    },
    async off(before) {
      if (before.includes('linger')) await works('loginctl', ['disable-linger']); // only if White Rabbit switched it on
      if (has(unit)) { await works('systemctl', [...(admin ? [] : ['--user']), 'disable', `${name}.service`]); fs.rmSync(unit, { force: true }); await works('systemctl', [...(admin ? [] : ['--user']), 'daemon-reload']); }
      fs.rmSync(entry, { force: true });
    },
  };
}

/** `wish` is 'status', 'on' or 'off'. Answers { how, on }: how is null where White Rabbit doesn't know the system. */
export async function startup(program, root, wish) {
  // The program keeps its place through updates. In a copy of the repository, it is whichever Node.js runs this.
  const w = ways(process.execPath, path.join(program, 'server', 'manage.js'), root), note = path.join(root, '.starts-with');
  if (!w) return { how: null, on: false };
  let kept = '';
  try { kept = fs.readFileSync(note, 'utf8'); } catch { /* it was never switched on */ }
  if (wish === 'on' && !(await w.is())) { const how = await w.on(); kept = typeof how === 'string' && w.how === 'boot' ? how : w.how; fs.writeFileSync(note, kept); }
  if (wish === 'off') { await w.off(kept); fs.rmSync(note, { force: true }); kept = ''; }
  return { how: kept.split(' ')[0] || w.how, on: await w.is() };
}
