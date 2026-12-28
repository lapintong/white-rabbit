// Addresses inside and outside the local network.
import os from 'node:os';

const PRIVATE = /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./, V4 = /^\d+(\.\d+){3}$/;
export const isPrivate = (ip) => V4.test(ip) && PRIVATE.test(ip);
export const isPublic = (ip) => V4.test(ip) && !PRIVATE.test(ip);
/** This computer's own address in the local network. Docker's and self-assigned ones don't count. */
export const near = () => Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal && !/^(172\.17|169\.254)\./.test(a.address))?.address;
