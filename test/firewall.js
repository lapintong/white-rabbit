// Opens and closes real firewall rules, so it only runs where that is wanted: on a throwaway computer with administrator rights.
import assert from 'node:assert/strict';
import { changeFirewall, commandsFor, firewallStatus } from '../server/ports.js';

if (!process.env.CI) throw new Error('This changes the firewall of this computer. It is meant for the automatic tests.');
const ports = [{ protocol: 'TCP', port: 45443 }, { protocol: 'UDP', port: 45478 }];
const before = await firewallStatus(ports);
console.log(process.platform, before, commandsFor(ports).length, 'commands');
if (before.includes('closed')) {
  await changeFirewall(ports);
  assert.deepEqual(await firewallStatus(ports), ['open', 'open']);
  await changeFirewall(ports, { remove: true });
  if (process.platform !== 'darwin') assert.deepEqual(await firewallStatus(ports), ['closed', 'closed']);
  console.log('opened and closed again');
}
