const test = require('node:test');
const assert = require('node:assert');
const { nextIndex } = require('./nav');

// a top row of 3 tiles and a bottom row of 2
const r = (x, y) => ({ x, y, w: 100, h: 60 });
const rects = [r(0, 0), r(120, 0), r(240, 0), r(0, 100), r(120, 100)];

test('arrow key navigation', () => {
  assert.strictEqual(nextIndex(rects, 0, 'right'), 1);
  assert.strictEqual(nextIndex(rects, 2, 'right'), 2); // at the edge: stays put
  assert.strictEqual(nextIndex(rects, 1, 'down'), 4);
  assert.strictEqual(nextIndex(rects, 2, 'down'), 4); // the closest one below
  assert.strictEqual(nextIndex(rects, 3, 'up'), 0);
  assert.strictEqual(nextIndex(rects, 0, 'left'), 0);
});
