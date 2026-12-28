const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// player.js runs in the page of whoever is watching: this gives it what it would find there. Returns what fps() says at the end of each
// stretch of [seconds, frames per second, how many of them this device loses, what else changes in the video], asking 4 times a second.
function counter(...stretches) {
  let now = 0, total = 0, dropped = 0;
  const video = { addEventListener() {}, canPlayType: () => '', readyState: 4, paused: false,
    getVideoPlaybackQuality: () => ({ totalVideoFrames: Math.floor(total), droppedVideoFrames: Math.floor(dropped) }) };
  const { fps } = vm.runInNewContext(`${fs.readFileSync(path.join(__dirname, 'player.js'), 'utf8')}\nlivePlayer(video, 0.6)`,
    { video, location: { pathname: '/party' }, self: { addEventListener() {} }, performance: { now: () => now } });
  return stretches.map(([seconds, rate, lost = 0, change = {}]) => {
    if (change.fresh) total = dropped = 0;
    Object.assign(video, change);
    let said;
    for (let i = 0; i < 4 * seconds; i++) { now += 250; total += rate / 4; dropped += lost / 4; said = fps(); }
    return said;
  });
}

test('tells each person watching how many frames per second they see', () => {
  assert.deepEqual(counter([5, 24], [5, 30], [5, 60]), [24, 30, 60]);
  assert.deepEqual(counter([5, 60, 22], [5, 4], [5, 0]), [38, 4, 0]); // a device that can't keep up, a bad connection, and a frozen picture
  assert.deepEqual(counter([5, 24], [5, 10], [5, 24]), [24, null, 24]); // paused: the TV repeats the picture 10 times a second
  assert.deepEqual(counter([5, 60], [1.5, 30, 0, { fresh: true }], [3, 30]), [60, null, 30]); // the browser counts each picture from zero
  assert.deepEqual(counter([5, 0, 0, { readyState: 1 }], [2.5, 24, 0, { readyState: 4 }], [5, 0, 0, { paused: true }], [2.5, 24, 0, { paused: false }]),
    [null, 24, null, 24]); // the time spent loading or paused does not count
  assert.deepEqual([...counter([5, NaN]), ...counter([5, 0])], [null, null]); // the browser does not count them, or always says 0
});
