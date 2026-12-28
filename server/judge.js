// Reading the results of the reachability test.
import { isPublic } from './lan.js';

/** The first thing to fix, in the order in which it makes sense to fix them. */
export function judge({ domain, resolved, ip, local, reachable, other, routerIp }) {
  if (!domain) return 'address';
  if (!resolved.length) return 'dns';
  if (!resolved.includes(ip)) return 'elsewhere';
  if (local === 'nothing') return 'https';
  if (!reachable) return routerIp && !isPublic(routerIp) ? 'shared' : 'port';
  if (other) return 'taken'; // the router sends the port to another computer
  return local === 'certificate' || local === 'other' ? local : null;
}
