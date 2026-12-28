const test = require('node:test');
const assert = require('node:assert/strict');
const { num, bytes, parse } = require('./proto');

test('writes and reads big numbers, text, and nested messages', () => {
  const msg = Buffer.concat([num(1, 0), num(3, 1920), num(6, 2 ** 40 + 5), bytes(2, 'jalapeño'), bytes(20, num(1, 7))]);
  const out = parse(msg);
  assert.deepEqual([out[1], out[3], out[6], out[2].toString(), parse(out[20])[1]], [0, 1920, 2 ** 40 + 5, 'jalapeño', 7]);
});

test('skips fixed 4- and 8-byte fields and does not hang on truncated data', () => {
  // 8-byte field 1 (screen rotation), 4-byte field 2, and then the width: what the emulator sends
  const msg = Buffer.concat([Buffer.from('0900000020000013c0', 'hex'), Buffer.from('1500000000', 'hex'), num(3, 1080)]);
  assert.deepEqual(parse(msg), { 3: 1080 });
  assert.doesNotThrow(() => parse(Buffer.from('0aff', 'hex')));
  assert.deepEqual(parse(Buffer.alloc(0)), {});
});
