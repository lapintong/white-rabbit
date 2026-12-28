// Opens ports in the home router through UPnP (Internet Gateway Device), if the router allows it.
// Everything here stays inside the local network, and nothing is opened unless the person who runs the server agreed.
import dgram from 'node:dgram';
import { isPrivate, near } from './lan.js';

const TARGETS = ['urn:schemas-upnp-org:device:InternetGatewayDevice:1', 'urn:schemas-upnp-org:device:InternetGatewayDevice:2', 'urn:schemas-upnp-org:service:WANIPConnection:1', 'urn:schemas-upnp-org:service:WANPPPConnection:1'];
const [testHost, testPort] = (process.env.UPNP_TEST ?? '').split(':');
const text = (xml, tag) => new RegExp(`<(?:\\w+:)?${tag}[^>]*>([^<]*)<`).exec(xml)?.[1].trim();
const escape = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const LEASE = 86_400;

/** Where routers on this network describe themselves. Only addresses inside the network count, and only the device that answered. */
function search(wait) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4'), found = new Set(), own = near();
    let timer = setTimeout(done, wait);
    function done() { clearTimeout(timer); socket.close(); resolve([...found]); }
    socket.on('error', () => { clearTimeout(timer); try { socket.close(); } catch { /* already */ } resolve([]); });
    socket.on('message', (m, from) => {
      const location = /^location:\s*(\S+)/im.exec(m.toString())?.[1];
      try { const url = new URL(location); if (url.protocol === 'http:' && url.hostname === from.address && isPrivate(from.address)) found.add(url.href); } catch { return; }
      if (found.size) { clearTimeout(timer); timer = setTimeout(done, 300); } // others may still be answering
    });
    socket.bind(0, () => {
      try { if (own && !testHost) socket.setMulticastInterface(own); } catch { /* the system picks one */ }
      for (const target of TARGETS) socket.send(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: ${target}\r\n\r\n`, Number(testPort || 1900), testHost || '239.255.255.250', () => {});
    });
  });
}
const get = async (url, options = {}) => {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4000), ...options });
  return [res.ok, (await res.text()).slice(0, 200_000)];
};
async function ask(router, action, fields = {}) {
  const [ok, xml] = await get(router.control, {
    method: 'POST', headers: { 'content-type': 'text/xml; charset="utf-8"', soapaction: `"${router.type}#${action}"` },
    body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${router.type}">${Object.entries(fields).map(([k, v]) => `<${k}>${escape(v)}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`,
  });
  if (!ok) throw Object.assign(new Error(text(xml, 'errorDescription') || 'The router refused.'), { code: Number(text(xml, 'errorCode')) || 0 });
  return xml;
}
/** The address of this computer on the router's side. */
const facing = (host) => new Promise((resolve) => {
  const s = dgram.createSocket('udp4');
  s.on('error', () => resolve(near())).connect(9, host, () => { const { address } = s.address(); s.close(); resolve(address); });
});

/** The router, with its internet address, or null if none on this network speaks UPnP. */
export async function findRouter(wait = 2500) {
  for (const location of await search(wait)) {
    try {
      const [ok, xml] = await get(location);
      if (!ok) continue;
      for (const [service] of xml.matchAll(/<service>[\s\S]*?<\/service>/g)) {
        const type = text(service, 'serviceType'), control = new URL(text(service, 'controlURL') ?? '', text(xml, 'URLBase') || location);
        if (!/^urn:schemas-upnp-org:service:WAN(IP|PPP)Connection:\d$/.test(type) || control.hostname !== new URL(location).hostname) continue;
        const router = { name: text(xml, 'friendlyName')?.slice(0, 60) || 'router', type, control: control.href, local: await facing(control.hostname) };
        try { router.external = text(await ask(router, 'GetExternalIPAddress'), 'NewExternalIPAddress'); } catch { continue; }
        if (router.external && router.external !== '0.0.0.0') return router;
      }
    } catch { /* try the next */ }
  }
  return null;
}
/** 'open' to this computer, taken by an 'other' one, 'closed', or 'unknown'. */
export async function mapping(router, { protocol, port, outside = port }) {
  try {
    const xml = await ask(router, 'GetSpecificPortMappingEntry', { NewRemoteHost: '', NewExternalPort: outside, NewProtocol: protocol });
    return text(xml, 'NewInternalClient') === router.local && Number(text(xml, 'NewInternalPort')) === port ? 'open' : 'other';
  } catch (e) { return e.code === 714 ? 'closed' : 'unknown'; }
}
/** Lasts a day and is renewed while the server runs, so it goes away by itself when the server does. Some routers only know “forever”. */
export async function openInRouter(router, { protocol, port, outside = port }) {
  if (await mapping(router, { protocol, port, outside }) === 'other') throw new Error(`The router already sends ${protocol} ${outside} to another computer. Remove that in the router first.`);
  const add = (lease) => ask(router, 'AddPortMapping', { NewRemoteHost: '', NewExternalPort: outside, NewProtocol: protocol, NewInternalPort: port, NewInternalClient: router.local, NewEnabled: 1, NewPortMappingDescription: `White Rabbit ${protocol} ${outside}`, NewLeaseDuration: lease });
  try { await add(LEASE); } catch (e) { if (![402, 725].includes(e.code)) throw e; await add(0); }
}
export async function closeInRouter(router, { protocol, port, outside = port }) {
  if (await mapping(router, { protocol, port, outside }) === 'open') await ask(router, 'DeletePortMapping', { NewRemoteHost: '', NewExternalPort: outside, NewProtocol: protocol });
}
