// Decides when the microphone is heard. It runs in the audio thread, so it goes on while the page is in the background.
export const LOWEST = -100; // decibels, where 0 is the loudest a microphone can get
const AHEAD = 0.02; // seconds. The sound waits this long, so that the start of a word isn't cut off.
const PAUSE = 0.3; // seconds without speech before voice detection closes
const QUIETEST = -55, LOUDEST = -35; // how far automatic sensitivity goes
const NEAR = 18; // decibels. Whoever sits at the microphone is at most this much quieter than usual.
const TARGET = -20, RAISE = 15, LOWER = -10; // where an even voice should be, and how far it is changed for that
export const DEFAULTS = { volume: 1, mode: 'voice', auto: true, sense: -50, held: false, delay: 0.2, even: false, near: false };
const decibels = (power) => (power > 0 ? Math.max(LOWEST, 10 * Math.log10(power)) : LOWEST);
/** Loud peaks bend instead of crackling. */
const soften = (x) => { const size = Math.abs(x); return size <= 0.9 ? x : Math.sign(x) * (0.9 + 0.1 * Math.tanh((size - 0.9) / 0.1)); };

export class Gate {
  constructor(rate) {
    Object.assign(this, { rate, ...DEFAULTS, open: false, level: LOWEST, threshold: QUIETEST, power: 0, slow: 0, gain: 0, boost: 1, keep: 0, at: 0, voice: null, known: 0, lift: 0 });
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
  /** How loud the person at the microphone usually speaks. Other voices, like a TV behind them, are quieter. */
  follow(length) {
    const now = decibels(this.slow), time = length / this.rate;
    if (now < Math.max(-60, this.room() + 10)) return;
    this.voice ??= now;
    if (now > this.voice) this.voice = Math.min(now, this.voice + (this.known < 1 ? 60 : 12) * time);
    else this.voice = Math.max(now, this.voice - (this.near ? 0.25 : 1) * time); // so that someone who really speaks softly now is heard again
    this.known += time;
  }
  room() { return this.lows.length ? decibels(Math.min(...this.lows)) : LOWEST; }
  process(input, output) {
    const { length } = output, step = 1 / (this.rate * 0.005), fall = 1 / (this.rate * 0.03);
    let sum = 0, raw = 0;
    for (let i = 0; i < length; i++) raw += (input?.[i] ?? 0) ** 2;
    this.learn(raw / length, length);
    this.follow(length);
    const wanted = !this.even ? 0 : this.known < 0.5 ? this.lift : Math.min(RAISE, Math.max(LOWER, TARGET - this.voice)), most = 6 * length / this.rate;
    this.lift += Math.max(-most, Math.min(most, wanted - this.lift)); // slowly, because sudden changes are heard
    const louder = this.volume * 10 ** (this.lift / 20), change = decibels(louder * louder);
    const from = this.boost, slope = (louder - from) / length;
    for (let i = 0; i < length; i++) { const x = soften((input?.[i] ?? 0) * (from + slope * i)); output[i] = x; sum += x * x; }
    this.boost = louder;
    const power = sum / length;
    this.power += (power - this.power) * (1 - Math.exp(-length / (this.rate * 0.01)));
    this.level = decibels(this.power);
    if (!this.auto) this.threshold = this.sense;
    else {
      this.threshold = Math.min(LOUDEST, Math.max(QUIETEST, this.room() + change + 10));
      if (this.near && this.voice !== null) this.threshold = Math.max(this.threshold, this.voice + change - NEAR);
    }
    // Once open, slightly quieter speech keeps it open. A threshold at the very bottom lets everything through.
    const open = this.mode === 'push' ? this.held : this.threshold <= LOWEST || this.level > this.threshold - (this.open ? 4 : 0);
    if (open) this.keep = this.rate * (AHEAD + (this.mode === 'push' ? this.delay : PAUSE));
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
