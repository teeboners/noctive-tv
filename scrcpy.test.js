const test = require('node:test');
const assert = require('node:assert/strict');
const { keyMsg, textMsgs, touchMsg, scrollMsg, inputMsgs, audioReader, audioSource } = require('./scrcpy');

test('the sound stays on the PC only with the "playback" capture: with "output" Android takes it off the speakers', () => {
  assert.deepEqual(audioSource(false), ['audio_source=output']);
  assert.deepEqual(audioSource(true), ['audio_source=playback', 'audio_dup=true']);
});

test('control messages in the scrcpy 4.1 format', () => {
  assert.equal(keyMsg(0, 4).toString('hex'), '0000' + '00000004' + '00000000' + '00000000');
  const touch = touchMsg(0, 10, 20, 1920, 1080);
  assert.equal(touch.length, 32);
  assert.equal(touch.toString('hex', 0, 10), '0200ffffffffffffffff'); // type, action, and mouse pointer (-1)
  assert.deepEqual([touch.readInt32BE(10), touch.readInt32BE(14), touch.readUInt16BE(18), touch.readUInt16BE(20)], [10, 20, 1920, 1080]);
  assert.deepEqual([touch.readUInt16BE(22), touch.readInt32BE(24), touch.readInt32BE(28)], [0xffff, 1, 1]);
  assert.deepEqual([touchMsg(1, 0, 0, 1, 1).readUInt16BE(22), touchMsg(1, 0, 0, 1, 1).readInt32BE(28)], [0, 0]);
  const scroll = scrollMsg(1, 2, 1920, 1080, 0, -1);
  assert.equal(scroll.length, 21);
  assert.equal(scroll.readInt16BE(15), -2048); // one notch: -1/16 in fixed point
  assert.equal(scrollMsg(0, 0, 1, 1, 0, 99).readInt16BE(15), 32767);
});

test('long text is split into chunks of up to 300 bytes without cutting characters', () => {
  const msgs = textMsgs('é'.repeat(200)); // 400 bytes
  assert.deepEqual(msgs.map((m) => m.readUInt32BE(1)), [300, 100]);
  assert.equal(Buffer.concat(msgs.map((m) => m.subarray(5))).toString(), 'é'.repeat(200));
});

test('reads the sound even if it arrives byte by byte', () => {
  const pcm = [];
  const read = audioReader((p) => pcm.push(p.toString('hex')));
  const packet = (data) => '0000000000000064' + (data.length / 2).toString(16).padStart(8, '0') + data; // time, size, and samples
  const stream = Buffer.from('00726177' + packet('01020304') + packet('0506') + packet(''), 'hex'); // codec "raw"
  for (const byte of stream) read(Buffer.from([byte]));
  assert.deepEqual(pcm, ['01020304', '0506', '']);
});

test('window events: positions as fractions, and anything invalid is ignored', () => {
  const size = { w: 1920, h: 1080 };
  const [touch] = inputMsgs({ t: 'touch', action: 'down', x: 1, y: 0.5 }, size);
  assert.deepEqual([touch.readInt32BE(10), touch.readInt32BE(14)], [1919, 540]);
  assert.equal(inputMsgs({ t: 'touch', action: 'move', x: 2, y: -1 }, size)[0].readInt32BE(10), 1919); // outside the picture: at the edge
  assert.equal(inputMsgs({ t: 'key', code: 4, up: true }, size)[0].readUInt8(1), 1);
  assert.equal(inputMsgs({ t: 'text', text: 'hello' }, size).length, 1);
  for (const bad of [
    { t: 'touch', action: 'toString', x: 0, y: 0 }, { t: 'touch', action: 'down', x: NaN, y: 0 },
    { t: 'key', code: '4' }, { t: 'key', code: 9999 }, { t: 'text', text: 5 }, { t: 'other' }, null,
  ]) assert.deepEqual(inputMsgs(bad, size), [], JSON.stringify(bad));
  assert.deepEqual(inputMsgs({ t: 'touch', action: 'down', x: 0, y: 0 }, { w: 0, h: 0 }), []); // no picture yet
});
