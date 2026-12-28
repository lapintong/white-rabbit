// Companies where White Rabbit can prove by itself that a domain is yours. The names are those that lego uses.
export const PROVIDERS = {
  zoneedit: { name: 'ZoneEdit', fields: { ZONEEDIT_USER: 'ZoneEdit user name', ZONEEDIT_AUTH_TOKEN: 'Dynamic DNS token (not your password)' }, env: { ZONEEDIT_PROPAGATION_TIMEOUT: '900', ZONEEDIT_POLLING_INTERVAL: '10' },
    help: 'At ZoneEdit, open the DNS settings of the domain and click the wrench next to “DYN records”. At the bottom, under “dynamic authentication”, click “enable” if it is off, then “view”. The user name is the one you sign in with.' },
  duckdns: { name: 'Duck DNS', free: true, fields: { DUCKDNS_TOKEN: 'Token' }, env: { DUCKDNS_PROPAGATION_TIMEOUT: '300', DUCKDNS_POLLING_INTERVAL: '5' }, help: 'Sign in at duckdns.org. The token is at the top of the page.' },
  dynu: { name: 'Dynu', free: true, fields: { DYNU_API_KEY: 'API key' }, env: { DYNU_PROPAGATION_TIMEOUT: '600' }, help: 'Sign in at dynu.com, open the control panel and then “API Credentials”. Copy the API key there.' },
  desec: { name: 'deSEC', free: true, fields: { DESEC_TOKEN: 'Token' }, env: { DESEC_PROPAGATION_TIMEOUT: '600', DESEC_POLLING_INTERVAL: '10' }, help: 'Sign in at desec.io, open the token management and make a new token. It is only shown once.' },
  freemyip: { name: 'FreeMyIP', free: true, fields: { FREEMYIP_TOKEN: 'Token' }, env: { FREEMYIP_PROPAGATION_TIMEOUT: '300', FREEMYIP_POLLING_INTERVAL: '5' }, help: 'The token is part of the update address that freemyip.com showed when you claimed the name, after “token=”.' },
  ipv64: { name: 'IPv64', free: true, fields: { IPV64_API_KEY: 'Account API key (not the update token)' }, env: { IPV64_PROPAGATION_TIMEOUT: '600', IPV64_POLLING_INTERVAL: '10' }, help: 'Sign in at ipv64.net and copy the API key of your account. The token for updating the address is a different one.' },
  cloudns: { name: 'ClouDNS', fields: { CLOUDNS_AUTH_ID: 'API user ID (auth-id)', CLOUDNS_AUTH_PASSWORD: 'API password' }, env: { CLOUDNS_PROPAGATION_TIMEOUT: '600' }, help: 'At ClouDNS, open “API & Resellers” and add an API user. If it is missing, your plan may not include it.' },
  cloudflare: { name: 'Cloudflare', free: true, fields: { CF_DNS_API_TOKEN: 'API token that may edit DNS for this domain' } },
  digitalocean: { name: 'DigitalOcean', fields: { DO_AUTH_TOKEN: 'API token' } },
  gandiv5: { name: 'Gandi', fields: { GANDIV5_PERSONAL_ACCESS_TOKEN: 'Personal access token' } },
  hetzner: { name: 'Hetzner', fields: { HETZNER_API_TOKEN: 'API token' }, env: { HETZNER_PROPAGATION_TIMEOUT: '300', HETZNER_POLLING_INTERVAL: '5' } },
  ...(process.env.CADDY_TEST === '1' && { exec: { name: 'Test', fields: { EXEC_PATH: 'Program' } } }),
};
/** Takes the access data out of a message. Some of these companies want it inside the address, which errors repeat. */
export const redact = (text, values) => Object.values(values).filter((v) => v.length > 3).reduce((t, v) => t.replaceAll(v, '•••').replaceAll(encodeURIComponent(v), '•••'), text);

/** What an error of lego means for the owner. */
export function explainDns(text) {
  if (/rateLimited/.test(text)) return 'later';
  if (/acme:error:caa/.test(text)) return 'caa';
  if (/time limit exceeded|acme:error:(dns|unauthorized)/.test(text)) return 'slow';
  if (/\b40[13]\b|unauthori[sz]ed|forbidden|credentials|authenticat|invalid (api )?(token|key)|login/i.test(text)) return 'access';
  return 'provider';
}
/** Lego's messages in plain words, with the step they belong to. Others stay out of the log. */
export function legoLine(e, name) {
  const m = e.msg ?? '';
  if (/^dns01: preparing/.test(m)) return { step: 'entry', text: `Adding a TXT entry for _acme-challenge.${e.domain} at ${name}.` };
  if (/^dns01: trying/.test(m)) return { step: 'wait', text: `${name} accepted the entry.` };
  if (/^dns01: waiting for record propagation$/.test(m)) return { step: 'wait', limit: e.timeout / 1e6, text: `Waiting until the entry can be seen in DNS, for up to ${Math.round(e.timeout / 6e10) || 1} min.` };
  if (/^dns01: waiting for record propagation\./.test(m)) return { step: 'wait', again: true, text: "The entry can't be seen everywhere yet." };
  if (/validated our request/.test(m)) return { step: 'check', text: "Let's Encrypt found the entry. The name is yours." };
  if (/^dns01: cleaning/.test(m)) return { text: `Removing the entry at ${name} again.` };
  if (/^Validations succeeded/.test(m)) return { step: 'check', text: "Asking Let's Encrypt for the certificate." };
  if (/responded with a certificate/.test(m)) return { step: 'check', text: 'The certificate is here.' };
  if (/Found CNAME/.test(m)) return { text: `${e.fqdn} points to ${e.cname}, so the entry has to be there.` };
  return null;
}
