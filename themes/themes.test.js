const test = require('node:test');
const assert = require('node:assert');
const { timeOfDay, inkOn, toneOf, colorsFrom, fitOf } = require('./themes');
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

test('an icon with a background fills its whole tile, and a loose logo keeps some room', () => {
  const size = 24, blue = [0, 128, 255, 255];
  const icon = (drawn) => fitOf(Uint8ClampedArray.from(Array.from({ length: size * size }, (_, i) => (drawn(i % size, Math.floor(i / size)) ? blue : [0, 0, 0, 0])).flat()), size);
  const plate = { '--fit': 1, '--face': '#0080ff', '--screen': '#0080ff', '--screen-ink': '#14181d' };
  assert.deepStrictEqual(icon(() => true), { '--crop': 'inset(0% 0% 0% 0%)', ...plate });
  assert.deepStrictEqual(icon((x, y) => x > 2 && x < 21 && y > 2 && y < 21), { '--crop': 'inset(12.5% 12.5% 12.5% 12.5%)', ...plate }); // its margins go away
  assert.strictEqual(icon((x, y) => Math.hypot(x - 11.5, y - 11.5) < 12)['--fit'], 1); // round
  assert.deepStrictEqual(icon((x, y) => y > 5 && y < 18), { '--crop': 'inset(25% 0% 25% 0%)', '--fit': 0.62 }); // too wide
  assert.strictEqual(icon((x, y) => Math.abs(x - 11.5) + Math.abs(y - 11.5) < 12)['--fit'], 0.62); // too little of it
  assert.deepStrictEqual(icon(() => false), {});
});

test('the curtain’s row always shows the chosen app', () => {
  for (const n of [1, 6, 10, 11, 40]) for (let i = 0; i < n; i++) {
    const x = place(i, n) - shift(i, n);
    assert.ok(x >= 100 && x <= 1820, `app ${i} of ${n} at ${x}`);
  }
});
