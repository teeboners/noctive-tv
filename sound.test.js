const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// sound.js runs on Chromium's audio thread: this gives it what it would find there
let Regulator;
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'sound.js'), 'utf8'), {
  AudioWorkletProcessor: class { port = {}; }, registerProcessor: (_name, c) => { Regulator = c; }, Float32Array, Int16Array, Math,
});

// Sends a 440 Hz tone in packets of 1024 samples, at the times arrive(n) says, and collects a few seconds of what comes out
function play(seconds, arrive) {
  const r = new Regulator(), out = [], tone = (i) => Math.round(16000 * Math.sin(2 * Math.PI * 440 * i / 48000));
  let sent = 0, most = 0;
  for (let t = 0; t < seconds; t += 128 / 48000) {
    while (arrive(sent) <= t) {
      r.port.onmessage({ data: Int16Array.from({ length: 2048 }, (_, i) => tone(1024 * sent + (i >> 1))).buffer });
      sent++;
    }
    const sides = [new Float32Array(128), new Float32Array(128)];
    assert.equal(r.process([], [sides]), true); // with false, Chromium shuts it off
    assert.deepEqual(sides[0], sides[1]);
    out.push(...sides[0]);
    if (t > 1) most = Math.max(most, r.wrote - r.read);
  }
  const start = out.findIndex((v) => v !== 0);
  // in this tone, neighboring samples never differ by more than 0.0282: more than that is a click. And silences: how many, how long
  let clicks = 0, holes = 0, mute = 0;
  for (let i = start + 1; i < out.length; i++) {
    if (Math.abs(out[i] - out[i - 1]) > 0.0285) clicks++;
    if (out[i] === 0 && out[i - 1] === 0) { mute++; if (out[i - 2] !== 0) holes++; }
  }
  return { clicks, holes, mute: mute / 48, start: start / 48, most: most / 48, r };
}
const PACKET = 1024 / 48000;

test('the sound comes out unbroken even if it arrives in fits and starts, about 0.2 s later', () => {
  const steady = play(5, (n) => n * PACKET);
  assert.deepEqual([steady.clicks, steady.holes, steady.r.step], [0, 0, 1]);
  assert.ok(steady.start >= 190 && steady.start <= 225, `starts at ${steady.start} ms`);
  // every half second, a 110 ms jam and then everything at once
  const jerky = play(20, (n) => { const t = n * PACKET; return t % 0.5 < 0.11 ? t - t % 0.5 + 0.11 : t; });
  assert.deepEqual([jerky.clicks, jerky.holes], [0, 0]);
});

test('the margin holds even if Android and the PC keep time differently', () => {
  for (const drift of [-0.002, 0.002]) {
    const { clicks, holes, r, most } = play(150, (n) => n * PACKET * (1 + drift));
    assert.deepEqual([clicks, holes], [0, 0], `with ${drift}`);
    assert.ok(Math.abs((r.wrote - r.read) / 48 - 200) < 70 && most < 280, `with ${drift}: ${(r.wrote - r.read) / 48} ms in store`);
  }
});

test('after a long jam it goes quiet once, smoothly, and the sound does not end up behind the picture', () => {
  const { clicks, holes, mute, r } = play(12, (n) => { const t = n * PACKET; return t > 4 && t < 4.8 ? 4.8 : t; });
  assert.equal(holes, 1);
  assert.ok(mute > 500 && mute < 700, `${mute} ms of silence`); // what the margin could not cover
  assert.ok(clicks <= 1, `${clicks} clicks`); // where it skipped the surplus
  assert.ok((r.wrote - r.read) / 48 <= 325);
});
