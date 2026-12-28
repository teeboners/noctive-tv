// Evens out the sound when casting. Runs on the window's audio thread (AudioWorklet, opened by screen.js): it takes what Android
// sends in fits and starts (48 kHz, stereo, 16-bit), keeps a margin, and plays it out steadily.
const RATE = 48000, MARGIN = 0.2 * RATE; // Android can fall behind by 0.1 s
const FULL = 1.5 * MARGIN; // more than this means it all came at once after a jam: skip it, or the sound would trail the picture
const SIZE = 32768, MASK = SIZE - 1; // ring buffer, in samples

class Regulator extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sides = [new Float32Array(SIZE), new Float32Array(SIZE)];
    this.wrote = 1; // samples stored and read since the start
    this.read = 1;
    this.playing = false;
    this.gain = 0; // fades over 3 ms when starting and stopping, so there is no click
    this.level = MARGIN; // how much is usually in store
    this.step = 1;
    this.landing = false;
    this.port.onmessage = ({ data }) => this.store(new Int16Array(data));
  }

  store(pcm) {
    if (this.wrote - this.read > FULL) return;
    const n = pcm.length >> 1;
    this.sides.forEach((side, c) => { for (let i = 0; i < n; i++) side[(this.wrote + i) & MASK] = pcm[2 * i + c] / 32768; });
    this.wrote += n;
  }

  // Android's clock and the PC's do not run at exactly the same speed: over a long movie the margin would drain or grow. When it
  // drifts more than 30 ms, this reads 0.4% faster or slower, which nobody notices, until it is back in place.
  regulate(stored) {
    this.level += (stored - this.level) / 750; // averaged over about 2 seconds
    const off = (this.level - MARGIN) / RATE;
    if (this.step === 1) { if (Math.abs(off) > 0.03) this.step = 1 + Math.sign(off) * 0.004; }
    else if (Math.sign(off) !== Math.sign(this.step - 1) || Math.abs(off) < 0.004) this.landing = true;
  }

  process(_inputs, [output]) {
    const stored = this.wrote - this.read, n = output[0].length;
    if (!this.playing) {
      if (stored < MARGIN) return true; // silence while the margin fills up
      this.playing = true;
      this.level = stored;
    }
    this.regulate(stored);
    const ending = stored < 3 * n; // about to run dry: go quiet and fill the whole margin again instead of stuttering along
    for (let i = 0; i < n; i++) {
      const j = Math.floor(this.read);
      let p = this.read - j;
      // the correction ends when it lines up with a sample: at normal speed they pass through untouched
      if (this.landing && p < 0.005) { p = 0; this.read = j; this.step = 1; this.landing = false; }
      this.gain = ending ? Math.max(0, this.gain - 1 / n) : Math.min(1, this.gain + 1 / n);
      for (let c = 0; c < output.length; c++) {
        const side = this.sides[c & 1], b = side[j & MASK];
        let value = b;
        if (p) { // smooth curve through four samples (Catmull-Rom): with two, the highs get dull
          const a = side[(j - 1) & MASK], d = side[(j + 1) & MASK], e = side[(j + 2) & MASK];
          value = b + p / 2 * (d - a + p * (2 * a - 5 * b + 4 * d - e + p * (3 * (b - d) + e - a)));
        }
        output[c][i] = value * this.gain;
      }
      this.read += this.step;
    }
    if (ending) this.playing = false;
    return true;
  }
}
registerProcessor('regulator', Regulator);
