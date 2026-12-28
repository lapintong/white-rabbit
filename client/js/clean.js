// Removes what cameras and phones hide in pictures and videos: where and when they were taken, and with what.
// It cuts those parts out of the file and leaves the picture itself untouched, so no quality is lost.
import { tr } from './i18n.js';

const text = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Exif also says which way up a photo is. That is the one part worth keeping. */
function orientation(b) {
  const v = view(b), little = text(b, 0, 2) === 'II', ifd = v.getUint32(4, little);
  for (let i = 0, n = v.getUint16(ifd, little); i < n; i++) {
    const at = ifd + 2 + i * 12;
    if (v.getUint16(at, little) === 0x0112) return v.getUint16(at + 8, little);
  }
  return 1;
}
const uprightTag = (o) => new Uint8Array([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);

function jpeg(b) {
  const out = [b.subarray(0, 2)], v = view(b);
  for (let at = 2; ;) {
    if (b[at] !== 0xff) throw new Error('Not a complete JPEG');
    const marker = b[at + 1];
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xd9) { out.push(b.subarray(at, at + 2)); return out; } // anything after the end is dropped
    let end = at + 2 + v.getUint16(at + 2);
    if (marker === 0xda) while (!(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) if (++end >= b.length) throw new Error('Not a complete JPEG');
    const app = marker >= 0xe0 && marker <= 0xef;
    if (marker === 0xe1 && text(b, at + 4, 6) === 'Exif\0\0') {
      let o = 1;
      try { o = orientation(b.subarray(at + 10, end)); } catch { /* damaged Exif has nothing worth keeping */ }
      if (o > 1 && o < 9) out.push(uprightTag(o));
    }
    // Kept: the format header, the color profile and Adobe's color flag.
    if (marker !== 0xfe && (!app || marker === 0xe0 || marker === 0xee || (marker === 0xe2 && text(b, at + 4, 11) === 'ICC_PROFILE'))) out.push(b.subarray(at, end));
    at = end;
  }
}

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'sBIT', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT']);
function png(b) {
  const out = [b.subarray(0, 8)], v = view(b);
  for (let at = 8; ;) {
    const type = text(b, at + 4, 4), end = at + 12 + v.getUint32(at);
    if (end > b.length) throw new Error('Not a complete PNG');
    if (PNG_KEEP.has(type)) out.push(b.subarray(at, end));
    if (type === 'IEND') return out;
    at = end;
  }
}

function webp(b) {
  const parts = [], v = view(b), stop = Math.min(b.length, 8 + v.getUint32(4, true));
  for (let at = 12; at + 8 <= stop;) {
    const type = text(b, at, 4), size = v.getUint32(at + 4, true), end = Math.min(stop, at + 8 + size + (size & 1));
    if (type === 'VP8X') { const head = b.slice(at, end); head[8] &= ~0x0c; parts.push(head); } // no longer has Exif or XMP
    else if (type !== 'EXIF' && type !== 'XMP ') parts.push(b.subarray(at, end));
    at = end;
  }
  const head = b.slice(0, 12);
  view(head).setUint32(4, 4 + parts.reduce((n, p) => n + p.length, 0), true);
  return [head, ...parts];
}

/** In MP4 and MOV files the hidden parts are blanked in place, because moving anything would break the video. */
function mp4(bytes) {
  const b = bytes.slice(), v = view(b);
  const walk = (at, stop) => {
    while (at + 8 <= stop) {
      let size = v.getUint32(at), head = 8;
      const type = text(b, at + 4, 4);
      if (size === 1) { size = Number(v.getBigUint64(at + 8)); head = 16; }
      const end = size === 0 ? stop : at + size;
      if (end < at + head || end > stop) throw new Error('Not a complete video');
      if (type === 'moov' || type === 'trak') walk(at + head, end);
      else if (['udta', 'meta', 'uuid'].includes(type)) { b.set([0x66, 0x72, 0x65, 0x65], at + 4); b.fill(0, at + head, end); } // “free”
      at = end;
    }
  };
  walk(0, b.length);
  return [b];
}

const VIDEO = /^video\/(mp4|quicktime|x-m4v|3gpp2?)$/;
/** Goes from one top part to the next and only loads those that can hide something, so a film of any size works. */
async function video(file) {
  const parts = [];
  for (let at = 0; at < file.size;) {
    const h = new Uint8Array(await file.slice(at, at + 16).arrayBuffer());
    if (h.length < 8) throw new Error('Not a complete video');
    const size = view(h).getUint32(0), type = text(h, 4, 4), end = size === 0 ? file.size : at + (size === 1 ? Number(view(h).getBigUint64(8)) : size);
    if (end < at + 8 || end > file.size) throw new Error('Not a complete video');
    const part = file.slice(at, end);
    if (['moov', 'udta', 'meta', 'uuid'].includes(type)) parts.push(...mp4(new Uint8Array(await part.arrayBuffer())));
    else parts.push(part);
    at = end;
  }
  return parts;
}
/** Returns the cleaned file, or null for a picture or video of a kind that this can't clean. */
export async function clean(file) {
  const start = new Uint8Array(await file.slice(0, 16).arrayBuffer()), all = async () => new Uint8Array(await file.arrayBuffer());
  let parts;
  try {
    if (start[0] === 0xff && start[1] === 0xd8) parts = jpeg(await all());
    else if (text(start, 1, 3) === 'PNG') parts = png(await all());
    else if (text(start, 0, 4) === 'RIFF' && text(start, 8, 4) === 'WEBP') parts = webp(await all());
    else if (VIDEO.test(file.type)) parts = await video(file);
    else return /^(image\/(?!gif|svg|bmp)|video\/(?!webm))/.test(file.type) ? null : file;
  } catch { return null; }
  return new File(parts, file.name, { type: file.type });
}

/* ---------- sounds ---------- */

/** ID3 and APE tags hold the title, the artist, comments and pictures. They sit before and after the sound. */
function mp3(b) {
  let at = 0, end = b.length;
  while (text(b, at, 3) === 'ID3') at += 10 + (((b[at + 6] & 127) << 21) | ((b[at + 7] & 127) << 14) | ((b[at + 8] & 127) << 7) | (b[at + 9] & 127)) + (b[at + 5] & 16 ? 10 : 0);
  if (end - at > 128 && text(b, end - 128, 3) === 'TAG') end -= 128;
  if (end - at > 32 && text(b, end - 32, 8) === 'APETAGEX') end -= view(b).getUint32(end - 20, true) + (view(b).getUint32(end - 12, true) >>> 31 ? 32 : 0);
  // What is left has to start like a sound.
  while (at < end && b[at] === 0) at++;
  if (at >= end || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0 || !(b[at + 1] & 6)) throw new Error('Not an MP3');
  return [b.subarray(at, end)];
}
function wav(b) {
  const parts = [], v = view(b);
  for (let at = 12; at + 8 <= b.length;) {
    const size = v.getUint32(at + 4, true), end = Math.min(b.length, at + 8 + size + (size & 1));
    if (['fmt ', 'fact', 'data'].includes(text(b, at, 4))) parts.push(b.subarray(at, end));
    at = end;
  }
  const head = b.slice(0, 12);
  view(head).setUint32(4, 4 + parts.reduce((n, p) => n + p.length, 0), true);
  return [head, ...parts];
}
/** Returns the cleaned sound with the type found inside it, and whether something may still be hidden in it. */
export async function cleanSound(file) {
  const b = new Uint8Array(await file.arrayBuffer()), out = (parts, type, hidden = false) => ({ sound: new Blob(parts, { type }), hidden });
  try {
    if (text(b, 0, 4) === 'RIFF' && text(b, 8, 4) === 'WAVE') return out(wav(b), 'audio/wav');
    if (text(b, 4, 4) === 'ftyp') return out(await video(file), 'audio/mp4');
    if (text(b, 0, 4) === 'OggS') return out([b], 'audio/ogg', true);
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return out([b], 'audio/webm', true);
    return out(mp3(b), 'audio/mpeg');
  } catch { throw new Error(tr("That file can't be used. Try an MP3, M4A, OGG, WAV or WebM file.")); }
}
