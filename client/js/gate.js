// Decides when the microphone is heard. It runs in the audio thread, so it goes on while the page is in the background.
export const LOWEST = -100; // decibels, where 0 is the loudest a microphone can get
const AHEAD = 0.02; // seconds. The sound waits this long, so that the start of a word isn't cut off.
const PAUSE = 0.3; // seconds without speech before voice detection closes
const QUIETEST = -55, LOUDEST = -35; // how far automatic sensitivity goes
export const DEFAULTS = { volume: 1, mode: 'voice', auto: true, sense: -50, held: false, delay: 0.2 };
const decibels = (power) => (power > 0 ? Math.max(LOWEST, 10 * Math.log10(power)) : LOWEST);
/** Loud peaks bend instead of crackling. */
const soften = (x) => { const size = Math.abs(x); return size <= 0.9 ? x : Math.sign(x) * (0.9 + 0.1 * Math.tanh((size - 0.9) / 0.1)); };

export class Gate {
  constructor(rate) {
    Object.assign(this, { rate, ...DEFAULTS, open: false, level: LOWEST, threshold: QUIETEST, power: 0, slow: 0, gain: 0, boost: 1, keep: 0, at: 0 });
    this.waiting = new Float32Array(Math.round(rate * AHEAD));
    this.lows = []; // the quietest moment of each half second, which is what the room sounds like without speech
    this.low = Infinity;
    this.counted = 0;
  }
  set(options) { Object.assign(this, options); }
  /** How loud the room is while nobody speaks. */
  learn(power, length) {
    if (!power) return; // a muted microphone says nothing about the room
    this.slow += (power - this.slow) * (1 - Math.exp(-length / (this.rate * 0.1)));
    if ((this.counted += length) < this.rate * 0.2) return; // the average has to settle first
    this.low = Math.min(this.low, this.slow);
    if (this.counted < this.rate * 0.7) return;
    this.lows = [...this.lows.slice(-7), this.low];
    this.low = Infinity;
    this.counted = this.rate * 0.2;
  }
  process(input, output) {
    const { length } = output, step = 1 / (this.rate * 0.005), fall = 1 / (this.rate * 0.03);
    let sum = 0;
    const from = this.boost, slope = (this.volume - from) / length;
    for (let i = 0; i < length; i++) { const x = soften((input?.[i] ?? 0) * (from + slope * i)); output[i] = x; sum += x * x; }
    this.boost = this.volume;
    const power = sum / length;
    this.power += (power - this.power) * (1 - Math.exp(-length / (this.rate * 0.01)));
    this.level = decibels(this.power);
    this.learn(power, length);
    if (!this.auto) this.threshold = this.sense;
    else if (this.lows.length) this.threshold = Math.min(LOUDEST, Math.max(QUIETEST, decibels(Math.min(...this.lows)) + 10));
    else this.threshold = QUIETEST;
    // Once open, slightly quieter speech keeps it open. A threshold at the very bottom lets everything through.
    const wanted = this.mode === 'push' ? this.held : this.threshold <= LOWEST || this.level > this.threshold - (this.open ? 4 : 0);
    if (wanted) this.keep = this.rate * (AHEAD + (this.mode === 'push' ? this.delay : PAUSE));
    else this.keep = Math.max(0, this.keep - length);
    this.open = this.keep > 0;
    for (let i = 0; i < length; i++) {
      const x = this.waiting[this.at];
      this.waiting[this.at] = output[i];
      this.at = (this.at + 1) % this.waiting.length;
      this.gain = this.open ? Math.min(1, this.gain + step) : Math.max(0, this.gain - fall);
      output[i] = x * this.gain;
    }
  }
}
