const test = require('node:test');
const assert = require('node:assert');
const { timeOfDay, inkOn, toneOf, colorsFrom } = require('./themes');
const { place, shift } = require('./curtain');

test('the view follows the time of day', () => {
  assert.deepStrictEqual([0, 5, 6, 8, 9, 18, 19, 21, 22].map(timeOfDay), ['night', 'night', 'dawn', 'dawn', 'day', 'day', 'sunset', 'sunset', 'night']);
});

test('text on the chosen color is readable', () => {
  assert.strictEqual(inkOn('#ffc3a4'), '#14181d');
  assert.strictEqual(inkOn('#ffff00'), '#14181d');
  assert.strictEqual(inkOn('#000080'), '#ffffff');
});

test('an app’s color comes from its icon', () => {
  const px = (...c) => Uint8ClampedArray.from(Array(9).fill(c).flat());
  assert.strictEqual(toneOf(px(255, 0, 0, 255)).h, 0);
  assert.strictEqual(toneOf(px(0, 0, 255, 255)).h, 240);
  assert.strictEqual(toneOf(px(255, 0, 40, 255)).h, 351); // does not go negative
  assert.strictEqual(toneOf(px(255, 255, 255, 255)).s, 0); // white: gray, not red
  assert.strictEqual(toneOf(px(255, 0, 0, 0)).s, 0); // transparent
  assert.match(colorsFrom({ h: 120, s: 1 })['--face'], /^hsl\(120 45% 20%\)$/);
});

test('the curtain’s row always shows the chosen app', () => {
  for (const n of [1, 6, 10, 11, 40]) for (let i = 0; i < n; i++) {
    const x = place(i, n) - shift(i, n);
    assert.ok(x >= 100 && x <= 1820, `app ${i} of ${n} at ${x}`);
  }
});
