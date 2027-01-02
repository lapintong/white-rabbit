// Keep in step with server/perms.js.
export const P = {
  VIEW: 1, SEND: 2, ATTACH: 4, REACT: 8, INVITE: 16, CONNECT: 32, SPEAK: 64, VIDEO: 128, THREADS: 256,
  MENTION_EVERYONE: 512, MANAGE_MESSAGES: 1024, MANAGE_CHANNELS: 2048, MANAGE_ROLES: 4096, MANAGE_EMOJI: 8192,
  MANAGE_GUILD: 16384, KICK: 32768, BAN: 65536, TIMEOUT: 131072, ADMIN: 262144,
  POLLS: 524288, MOVE: 1048576,
};
export const ALL = Object.values(P).reduce((a, b) => a | b, 0);
export const PERM_GROUPS = [
  ['General', [
    ['VIEW', 'View channels'], ['INVITE', 'Create invites'], ['MANAGE_CHANNELS', 'Manage channels'], ['MANAGE_ROLES', 'Manage roles and permissions'],
    ['MANAGE_EMOJI', 'Manage emoji'], ['MANAGE_GUILD', 'Manage community, invites and audit log'],
  ]],
  ['Text', [
    ['SEND', 'Send messages'], ['ATTACH', 'Attach files'], ['REACT', 'Add reactions'], ['THREADS', 'Start threads'], ['POLLS', 'Create polls'],
    ['MENTION_EVERYONE', 'Mention everyone, here and any role'], ['MANAGE_MESSAGES', 'Delete and pin messages'],
  ]],
  ['Voice', [['CONNECT', 'Join voice channels'], ['SPEAK', 'Speak'], ['VIDEO', 'Use camera and share screen']]],
  ['Members', [['MOVE', 'Move members between voice channels'], ['TIMEOUT', 'Time out members'], ['KICK', 'Kick members'], ['BAN', 'Ban members']]],
  ['Everything', [['ADMIN', 'Administrator: has every permission']]],
];
export const CHANNEL_PERMS = ['VIEW', 'SEND', 'ATTACH', 'REACT', 'THREADS', 'POLLS', 'MENTION_EVERYONE', 'MANAGE_MESSAGES', 'CONNECT', 'SPEAK', 'VIDEO', 'MANAGE_CHANNELS', 'MANAGE_ROLES'];
export const permLabel = (key) => PERM_GROUPS.flatMap((g) => g[1]).find((p) => p[0] === key)[1];

/** Whether something in the channel list is a channel that people open, and not a heading or a line. */
export const isPlace = (c) => !['category', 'separator'].includes(c.type);
/** The top of the channel list in the order in which people see it: channels without a category first, then categories. A separator
 *  stays where it was put. Keep in step with server/routes/channels.js. */
export function topOrder(channels) {
  const list = channels.filter((c) => c.type !== 'thread' && !c.parentId), last = list.findLastIndex(isPlace), first = list.filter((c, i) => c.type !== 'category' && i <= last);
  return [...first, ...list.filter((c) => !first.includes(c))];
}

/** How high someone stands in a community, worked out from its own roles: 3 its owner, 2 who manages it, 1 who moderates, 0 everyone else. Keep in step with server/perms.js. */
export const standing = (owner, perms) => (owner ? 3 : perms & P.MANAGE_GUILD ? 2 : perms & (P.MANAGE_MESSAGES | P.KICK | P.BAN | P.TIMEOUT) ? 1 : 0);
/** What the roles of a member and the permissions given to them alone allow in the whole community. */
export function permsOf(g, m) {
  const p = g.roles.reduce((a, r) => (r.id === g.id || m.roles.includes(r.id) ? a | r.perms : a), m.allow ?? 0);
  return m.user.id === g.ownerId || p & P.ADMIN ? ALL : m.visiting ? p | (ALL & ~P.ADMIN) : p;
}
export const standingOf = (g, m) => standing(m.user.id === g.ownerId, permsOf(g, m));
/** What the community's roles have to allow for each thing people do in forums. Its admins can ask for a standing as well. */
const FORUM = { topics: P.SEND | P.THREADS, replies: P.SEND, files: P.SEND | P.ATTACH, moderate: P.MANAGE_MESSAGES, boards: P.MANAGE_CHANNELS };
export const forumCan = (c, action, level) => (c.perms & FORUM[action]) === FORUM[action] && level >= (c.rules?.[action] ?? 0);

/** Who can see a guild channel, worked out from the same members and roles the app displays. Message keys go to exactly these people. */
export function viewersOf(g, c) {
  if (c.type === 'thread') c = g.channels.find((x) => x.id === c.parentId);
  if (!c) return [];
  const own = c.overwrites.length ? c.overwrites : g.channels.find((x) => x.id === c.parentId)?.overwrites ?? [];
  return g.members.filter((m) => {
    let p = permsOf(g, m);
    if (p === ALL) return true;
    let allow = 0, deny = 0;
    for (const o of own) {
      if (o.roleId === g.id) p = (p & ~o.deny) | o.allow;
      else if (m.roles.includes(o.roleId)) { allow |= o.allow; deny |= o.deny; }
    }
    return !!(((p & ~deny) | allow) & P.VIEW);
  }).map((m) => m.user.id);
}
