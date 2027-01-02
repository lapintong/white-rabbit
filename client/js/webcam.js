// The camera, with a blurred or replaced background. Everything happens on this device: the others only ever receive the
// finished picture. When the background can't be hidden, nothing is sent at all, so nobody's room is shown by mistake.
import { tr } from './i18n.js';
import { limits } from './outline.js';

/** The size of the picture that the model looks at. Wide cameras keep their shape, so that nobody gets squeezed. */
const findSize = (w, h) => (w > h ? [256, 144] : [256, 256]);
const PASS = `#version 300 es
out vec2 at; void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; at = p; gl_Position = vec4(p * 2.0 - 1.0, 0, 1); }`;
const HEAD = `#version 300 es
precision highp float; in vec2 at; out vec4 color; uniform sampler2D frame, mask, back; uniform vec2 step_, crop, shift, dots, sure; uniform bool blurred;`;
/** Leaves the person out before blurring, so that no glow of them surrounds the edge. */
const ROOM = `${HEAD} void main() { float room = 1.0 - smoothstep(0.1, 0.5, texture(mask, at).r); color = vec4(texture(frame, at).rgb * room, room); }`;
const BLUR = `${HEAD} void main() { vec4 sum = vec4(0); float all = 0.0; for (int i = -8; i <= 8; i++) { float w = exp(-float(i * i) / 32.0); sum += texture(back, at + step_ * float(i)) * w; all += w; } color = sum / all; }`;
/** The mask is coarse. Nearby dots of a similar color count most, which makes the edge follow hair and shoulders. */
const EDGE = `${HEAD} void main() {
  vec3 here = texture(frame, at).rgb; float sum = 0.0, all = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { vec2 q = at + vec2(x, y) * 1.2 / dots; vec3 d = texture(frame, q).rgb - here; float w = exp(-dot(d, d) * 45.0 - float(x * x + y * y) * 0.18); sum += texture(mask, q).r * w; all += w; }
  color = vec4(smoothstep(sure.x, sure.y, sum / all)); }`;
const JOIN = `${HEAD} void main() { vec2 p = vec2(at.x, 1.0 - at.y); vec4 b = texture(back, blurred ? p : (p - 0.5) * crop + 0.5 + shift); color = vec4(mix(blurred ? b.rgb / max(b.a, 0.004) : b.rgb, texture(frame, p).rgb, texture(mask, p).r), 1); }`;

function painter(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' });
  if (!gl) throw new Error(tr("This device can't draw backgrounds, because its graphics support (WebGL 2) is off."));
  const compile = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s; };
  const program = (text) => {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, PASS));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, text));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(tr`Drawing the background failed: ${gl.getProgramInfoLog(p)}`);
    gl.useProgram(p);
    ['frame', 'mask', 'back'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(p, name), i));
    return { p, set: (name, x, y) => (y === undefined ? gl.uniform1i(gl.getUniformLocation(p, name), x) : gl.uniform2f(gl.getUniformLocation(p, name), x, y)) };
  };
  const texture = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const use = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };
  const room = program(ROOM), blur = program(BLUR), edge = program(EDGE), join = program(JOIN), frame = texture(), mask = texture(), picture = texture();
  const [half, ...small] = [2, 4, 4].map((part) => ({ part, t: texture(), f: gl.createFramebuffer() })); // steps in between, at a part of the size
  let w = 0, h = 0, drawing = null;
  gl.bindVertexArray(gl.createVertexArray());
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const draw = (target, [x, y]) => { gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, x, y); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  return {
    gl,
    /** Keeps the frame that the mask is being made for, so both belong together. */
    frame(video) { use(0, frame); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video); },
    picture(source) { use(2, picture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); },
    paint(person, size, sure, { strength, crop, shift }) {
      if (w !== canvas.width || h !== canvas.height) {
        [w, h] = [canvas.width, canvas.height];
        for (const s of [half, ...small]) { use(2, s.t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, Math.ceil(w / s.part), Math.ceil(h / s.part), 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindFramebuffer(gl.FRAMEBUFFER, s.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.t, 0); }
      }
      use(0, frame);
      use(1, mask);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, ...size, 0, gl.RED, gl.UNSIGNED_BYTE, person);
      gl.useProgram(edge.p);
      edge.set('dots', ...size);
      edge.set('sure', ...sure);
      draw(half.f, [Math.ceil(w / 2), Math.ceil(h / 2)]);
      if (strength) {
        const area = [Math.ceil(w / 4), Math.ceil(h / 4)];
        use(2, picture);
        gl.useProgram(room.p);
        draw(small[0].f, area);
        gl.useProgram(blur.p);
        for (const part of [1, 0.45]) for (const [from, to, x, y] of [[0, 1, 1, 0], [1, 0, 0, w / h]]) { use(2, small[from].t); blur.set('step_', x * strength * part, y * strength * part); draw(small[to].f, area); }
        use(2, small[0].t);
      } else use(2, picture);
      use(1, half.t);
      gl.useProgram(join.p);
      join.set('blurred', strength ? 1 : 0);
      if (!strength) { join.set('crop', ...crop); join.set('shift', ...shift); }
      draw(null, [w, h]);
      drawing = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
    },
    /** Whether the last picture is still being drawn. Without waiting for it, a slow device would fall further and further behind. */
    busy() {
      if (!drawing || gl.getSyncParameter(drawing, gl.SYNC_STATUS) !== gl.SIGNALED) return !!drawing;
      gl.deleteSync(drawing);
      drawing = null;
      return false;
    },
  };
}

/* ---------- background pictures ---------- */

const BLURS = { blur: 0.0035, strong: 0.0085 };
const event = (el, good) => new Promise((ok, bad) => { el.addEventListener(good, ok, { once: true }); el.addEventListener('error', () => bad(new Error(tr("This background can't be shown. Choose another one."))), { once: true }); });

/** Moving pictures give their current frame each time. `frame()` returns null when nothing changed. */
async function load({ url, type, file }) {
  if (type?.startsWith('video/')) {
    const video = Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, src: url });
    await event(video, 'loadeddata');
    await video.play();
    return { width: video.videoWidth, height: video.videoHeight, frame: () => (video.readyState > 1 ? video : null), close: () => { video.pause(); video.removeAttribute('src'); video.load(); } };
  }
  if (type === 'image/gif' && file && window.ImageDecoder) {
    const decoder = new ImageDecoder({ type, data: await file.arrayBuffer() });
    await decoder.tracks.ready;
    const count = async () => { await decoder.completed; return decoder.tracks.selectedTrack.frameCount; };
    let now = (await decoder.decode({ frameIndex: 0 })).image, fresh = true, index = 0, timer, closed = false;
    const n = await count(), size = { width: now.displayWidth, height: now.displayHeight };
    const next = () => {
      timer = setTimeout(async () => {
        index = (index + 1) % n;
        const { image } = await decoder.decode({ frameIndex: index }).catch(() => ({}));
        if (closed || !image) return image?.close();
        now.close();
        now = image;
        fresh = true;
        next();
      }, Math.max(20, (now.duration ?? 100_000) / 1000));
    };
    if (n > 1) next();
    return { ...size, frame: () => (fresh ? ((fresh = false), now) : null), close: () => { closed = true; clearTimeout(timer); now.close(); decoder.close(); } };
  }
  const image = new Image();
  image.src = url;
  await image.decode().catch(() => { throw new Error(tr("This background can't be shown. Choose another one.")); });
  const scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight)), still = document.createElement('canvas');
  Object.assign(still, { width: Math.round(image.naturalWidth * scale), height: Math.round(image.naturalHeight * scale) });
  still.getContext('2d').drawImage(image, 0, 0, still.width, still.height);
  let fresh = true;
  return { width: still.width, height: still.height, frame: () => (fresh ? ((fresh = false), still) : null), close() {} };
}
/** Fills the picture without stretching the background. Zoom goes from 1 up, and x and y from -1 to 1. */
export function fit(media, out, { zoom = 1, x = 0, y = 0 } = {}) {
  const wide = (media.width / media.height) / (out.width / out.height), crop = [Math.min(1, 1 / wide) / zoom, Math.min(1, wide) / zoom];
  return { crop, shift: [(x * (1 - crop[0])) / 2, (y * (1 - crop[1])) / 2] };
}

/** Turns the camera's own stream into a track with another background. */
function effect({ fps, onProblem }) {
  const canvas = document.createElement('canvas'), video = Object.assign(document.createElement('video'), { muted: true, playsInline: true }), look = document.createElement('canvas'), brush = painter(canvas);
  const worker = new Worker(new URL('./cutout.js', import.meta.url), { type: 'module' }), seen = look.getContext('2d', { willReadFrequently: true });
  let track = null, background = null, media = null, waiting = false, at = -1, closed = false, first, failed, began = 0, slow = 0, part = 1, sure = limits();
  const started = new Promise((ok, bad) => { first = ok; failed = bad; });
  started.catch(() => {});
  const problem = (text) => { if (closed) return; console.info('background', text); const e = new Error(tr("The background can't be hidden on this device right now, so your camera stays off.")); failed(e); onProblem(e); };
  canvas.addEventListener('webglcontextlost', () => problem('the graphics stopped'));
  worker.onerror = (e) => problem(e.message);
  const beat = () => {
    if (waiting || !background || brush.busy()) return;
    if (began && part === 1) { // a device that keeps taking longer than a tenth of a second gets a smaller picture, which moves better
      slow = performance.now() - began > 100 ? slow + 1 : 0;
      if (slow > 15) part = 0.5;
    }
    began = 0;
    if (video.readyState < 2 || video.currentTime === at) return;
    at = video.currentTime;
    waiting = true;
    began = performance.now();
    const width = Math.round(video.videoWidth * part), height = Math.round(video.videoHeight * part);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    brush.frame(video);
    const [w, h] = findSize(width, height);
    if (look.width !== w || look.height !== h) Object.assign(look, { width: w, height: h });
    seen.drawImage(video, 0, 0, w, h);
    const image = seen.getImageData(0, 0, w, h);
    worker.postMessage({ image }, [image.data.buffer]);
  };
  worker.onmessage = ({ data }) => {
    if (closed) return;
    if (data.error) return problem(data.error);
    if (data.beat) return beat();
    if (!data.mask) return;
    waiting = false;
    const picture = media?.frame();
    if (picture) brush.picture(picture);
    brush.paint(data.mask, [data.width, data.height], sure, media ? fit(media, canvas, background) : { strength: BLURS[background.id] });
    first();
  };
  worker.postMessage({ fps });
  return {
    async source(stream) { video.srcObject = stream; at = -1; await video.play(); },
    async show(next) {
      const loaded = next.url ? await load(next) : null;
      if (closed) return loaded?.close();
      media?.close();
      [media, background] = [loaded, next];
    },
    edge(next) { sure = limits(next); },
    /** The finished track, once the first picture with a hidden background exists. */
    async track() { await started; return (track ??= canvas.captureStream(fps).getVideoTracks()[0]); },
    close() { closed = true; failed(new Error('closed')); worker.terminate(); media?.close(); video.srcObject = null; track?.stop(); brush.gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}

/* ---------- the camera ---------- */

const NONE = 'none', rules = ({ camera, height, fps }) => ({ video: { deviceId: camera || undefined, width: { ideal: Math.round(height * 16 / 9) }, height: { ideal: height }, frameRate: { ideal: fps } } });
const same = (a, b) => ['camera', 'height', 'fps'].every((k) => a[k] === b[k]);

/**
 * Opens the camera. `wanted` holds camera, height, fps, edge (see outline.js) and background: { id: 'none' | 'blur' | 'strong' } or { id, url, file, type, zoom, x, y }.
 * The stream stays the same object while its track is swapped. Whoever uses it sets onTrack(new, old), onEnd() and onProblem(error).
 */
export async function openCam(wanted) {
  const stream = new MediaStream(), cam = { stream, onTrack() {}, onEnd() {}, onProblem() {} };
  let raw = null, magic = null, have = {}, stopped = false, work = Promise.resolve();
  const put = (track) => {
    const [old] = stream.getVideoTracks();
    if (old === track) return;
    track.contentHint = 'motion';
    if (old) stream.removeTrack(old);
    stream.addTrack(track);
    if (old) cam.onTrack(track, old);
  };
  const change = async (next) => {
    if (stopped) return;
    if (!raw || !same(have, next)) {
      const fresh = await navigator.mediaDevices.getUserMedia(rules(next));
      if (stopped) return fresh.getTracks().forEach((t) => t.stop());
      const before = raw;
      raw = fresh;
      raw.getVideoTracks()[0].addEventListener('ended', () => raw === fresh && !stopped && cam.onEnd());
      if (magic) await magic.source(raw);
      else if (before) put(raw.getVideoTracks()[0]);
      before?.getTracks().forEach((t) => t.stop());
    }
    if (next.background.id === NONE) {
      put(raw.getVideoTracks()[0]);
      magic?.close();
      magic = null;
    } else {
      const made = magic ?? effect({ fps: Math.min(30, next.fps), onProblem: (e) => cam.onProblem(e) });
      try {
        made.edge(next.edge);
        await made.show(next.background);
        if (made !== magic) await made.source(raw);
        const track = await made.track();
        if (stopped) return made.close();
        magic = made;
        put(track);
      } catch (e) { if (made !== magic) made.close(); throw e; }
    }
    have = next;
  };
  cam.change = (next) => (work = work.catch(() => {}).then(() => change(next)));
  cam.stop = () => { stopped = true; magic?.close(); for (const s of [raw, stream]) s?.getTracks().forEach((t) => t.stop()); };
  try { await cam.change(wanted); } catch (e) { cam.stop(); throw e; }
  return cam;
}
