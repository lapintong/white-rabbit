import { Gate } from './gate.js';

registerProcessor('gate', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.gate = new Gate(sampleRate);
    this.quiet = 0;
    this.port.onmessage = ({ data }) => { if (data === 'stop') this.stopped = true; else this.gate.set(data); };
  }
  process([input], [output]) {
    const { gate } = this;
    gate.process(input[0], output[0]);
    if ((this.quiet += output[0].length) > sampleRate / 20) { // often enough for a moving bar
      this.quiet = 0;
      this.port.postMessage({ level: gate.level, open: gate.open, threshold: gate.threshold });
    }
    return !this.stopped;
  }
});
