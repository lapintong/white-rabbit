// Keeps a stream fluid when a scene needs more than the connection or the computer can give. Browsers answer that by
// leaving out frames, which viewers see as lag. A slightly smaller picture costs far less than a jerky one.

/** Bits per second for one viewer. Film-like movement needs more than text, and the top rates need less for each frame. */
export const screenBitrate = ({ height, fps, style }) => {
  const pixels = height * height * 16 / 9, rate = fps || 120;
  return Math.min(80e6, Math.max(2.5e6, pixels * Math.min(60, rate) * (style === 'detail' ? 0.05 : 0.075) * (rate > 60 ? 1.4 : 1)));
};

export const SCALES = [1, 1.25, 1.5, 2, 3];
const SMALLEST = 360; // lines; below this, a game can't be followed anyway
const FIRST_WAIT = 12, LONGEST_WAIT = 120; // seconds of calm before a larger picture is tried again

export const steady = () => ({ at: 0, bad: 0, calm: 0, wait: FIRST_WAIT, tried: false, cheap: false, busy: 0 });
/**
 * Called once a second for each viewer, with what the browser reports. Returns whether something has to change.
 * `source` is how many frames a second the screen delivers, `fps` how many are sent, `height` the size of the screen's
 * picture, `sent` that of the one that goes out, which the browser may have shrunk itself, and `limited` what the browser says is holding it back. s.at is the step in SCALES, and s.cheap asks for a
 * codec that is easier on the processor.
 */
export function adjust(s, { source = 0, fps = 0, height, sent = height, limited }) {
  const held = limited === 'bandwidth' || limited === 'cpu', before = `${s.at}${s.cheap}`;
  // A still screen delivers few frames, and then there is nothing to miss.
  const missing = held && source >= 10 ? 1 - fps / source : 0;
  if (missing > 0.15) {
    s.calm = 0;
    s.bad += missing > 0.4 ? 2 : 1;
  } else {
    s.bad = Math.max(0, s.bad - 1);
    s.calm++;
  }
  s.busy = limited === 'cpu' ? s.busy + 1 : 0;
  if (s.busy >= 4) s.cheap = true; // stays for this stream, because going back would only repeat the trouble
  if (s.bad >= 3) {
    if (s.at < SCALES.length - 1 && height / SCALES[s.at + 1] >= SMALLEST && sent > SMALLEST) s.at++;
    // The larger picture was too much again, so wait longer before the next try. Action scenes come and go.
    if (s.tried) s.wait = Math.min(LONGEST_WAIT, s.wait * 2);
    s.bad = 0;
    s.tried = false;
  } else if (s.at && s.calm >= s.wait) {
    s.at--;
    s.calm = 0;
    s.tried = true;
  } else if (s.tried && s.calm >= 30) {
    s.tried = false;
    s.wait = FIRST_WAIT;
  }
  return `${s.at}${s.cheap}` !== before;
}
