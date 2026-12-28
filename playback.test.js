const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { setTimeout: sleep } = require('node:timers/promises');
const { createPlayback, playbackOf } = require('./playback');

const MOVIE = { app: 'com.movies', screen: 'com.movies/.Player', home: false };
const SESSION = { ...MOVIE, sound: 2, session: 3, at: 60000, length: 600000, speed: 1, actions: 256 | 32, title: 'Dawn' };

// a fake Android: it writes down the orders, and answers(order, say) plays the part of the app
function device(answers = () => {}) {
  const orders = [], fronts = [], playing = [], procs = [];
  let changes = 0;
  const say = (news) => procs.at(-1).stdout.write(`${JSON.stringify(news)}\n`);
  const playback = createPlayback({
    apk: 'no-keyboard.apk', wait: 40, isOn: async () => true, adb: async () => {},
    onFront: (news, before) => fronts.push([before.app, news.app]), onPlaying: (now) => playing.push(now && { ...now }), onAppsChanged: () => { changes++; },
    adbSpawn() {
      const stdin = Object.assign(new EventEmitter(), { write(text) { const order = text.trim(); orders.push(order); setImmediate(answers, order, say); } });
      procs.push(Object.assign(new EventEmitter(), { stdin, stdout: new PassThrough(), stderr: new PassThrough() }));
      return procs.at(-1);
    },
  });
  // what Android says takes a moment to arrive
  return { playback, orders, fronts, playing, procs, changes: () => changes, say: async (news) => { say(news); await sleep(5); } };
}

test('an app with media controls gets exact orders, and skips add up without waiting for it', async () => {
  const { playback, orders, playing, say } = device((order, tell) => {
    if (order === 'pause') tell({ ...SESSION, sound: 3, session: 2, speed: 0, at: 70000 });
  });
  await playback.start();
  await say(SESSION);
  assert.deepEqual(playing.at(-1), { playing: true, title: 'Dawn', at: 60000, length: 600000, speed: 1, seek: true, next: true, previous: false });
  await playback.press(85);
  assert.equal(playing.at(-1).playing, false);
  playback.press(90); playback.press(90); playback.press(89);
  assert.deepEqual(orders, ['pause', 'seek 80000', 'seek 90000', 'seek 80000']);
  playback.seek(9e9); playback.seek(-5); playback.seek(NaN); playback.seek(1e300); playback.press(87);
  assert.deepEqual(orders.slice(4), ['seek 600000', 'seek 0', 'next']);
  await sleep(80);
  assert.equal(orders.at(-1), 'say'); // and then it checks where the app really is
});

test('an app that only takes keys gets the playback ones', async () => {
  const { playback, orders, playing, say } = device((order, tell) => { if (order === 'key 85') tell({ ...MOVIE, sound: 3, at: 0 }); });
  await playback.start();
  await say({ ...MOVIE, sound: 2, at: 0 });
  await playback.press(127); // pause
  await playback.press(127); // it already is: a key that toggles would start it again
  playback.press(90);
  playback.press(90, true); playback.press(85, true); // held down
  assert.deepEqual(orders, ['key 85', 'key 90', 'key 90']);
  assert.deepEqual([playing.at(-1).playing, playing.at(-1).seek], [false, false]);
});

test('an app that ignores them gets the ones on the remote, right away from the second time on', async () => {
  let sound = 2;
  const { playback, orders, say } = device((order, tell) => {
    if (['key 85', 'key 90'].includes(order)) tell({ ignored: Number(order.slice(4)) });
    if (order === 'key 23') tell({ ...MOVIE, sound: (sound = 5 - sound), at: 0 });
  });
  await playback.start();
  await say({ ...MOVIE, sound, at: 0 });
  await playback.press(85);
  await playback.press(85);
  playback.press(90);
  await sleep(10);
  playback.press(89);
  assert.deepEqual(orders, ['key 85', 'key 23', 'key 23', 'key 90', 'key 22', 'key 21']);
});

test('an app that takes the key and does nothing gets OK after a moment, unless it was pressed again', async () => {
  const { playback, orders, say } = device();
  await playback.start();
  await say({ ...MOVIE, sound: 2, at: 0 });
  await playback.press(85);
  assert.deepEqual(orders, ['key 85', 'key 23']);
  orders.length = 0;
  await Promise.all([playback.press(85), sleep(10).then(() => playback.press(85))]);
  assert.deepEqual(orders, ['key 85', 'key 85', 'key 23']);
});

test('a way that worked is not followed by others when the app is slow once; if it fails, the next time tries them all', async () => {
  let slow = false;
  const { playback, orders, say } = device((order, tell) => { if (order === 'key 85' && !slow) tell({ ...MOVIE, sound: 3, at: 0 }); });
  await playback.start();
  await say({ ...MOVIE, sound: 2, at: 0 });
  await playback.press(85);
  await say({ ...MOVIE, sound: 2, at: 0 });
  slow = true;
  await playback.press(85);
  assert.deepEqual(orders, ['key 85', 'key 85']);
  await playback.press(85);
  assert.deepEqual(orders.slice(2), ['key 85', 'key 23']);
});

test('paused from here, it can be resumed even if the app let go of the sound, until it plays again or another screen comes up', async () => {
  const { playback, playing, say } = device((order, tell) => { if (order === 'key 85') tell({ ...MOVIE, sound: 0, at: 0 }); });
  await playback.start();
  for (const next of [{ ...MOVIE, sound: 2 }, { ...MOVIE, screen: 'com.movies/.Catalog', sound: 0 }]) {
    await say({ ...MOVIE, sound: 2, at: 0 });
    await playback.press(85);
    assert.equal(playing.at(-1).playing, false);
    await say({ ...next, at: 0 });
    await say({ ...next, sound: 0, at: 1 }); // back at the app's catalog
    assert.equal(playing.at(-1), null);
  }
});

test('an app with media controls says by itself when there is nothing left to resume', async () => {
  const { playback, playing, say } = device((order, tell) => { if (order === 'pause') tell({ ...SESSION, sound: 0, session: 2, speed: 0 }); });
  await playback.start();
  await say(SESSION);
  await playback.press(85);
  assert.equal(playing.at(-1).playing, false);
  await say({ ...MOVIE, sound: 0, at: 0 });
  assert.equal(playing.at(-1), null);
});

test('says when the front app changes and when apps come and go; the home screen has nothing to control', async () => {
  const { playback, fronts, playing, say, changes } = device();
  await playback.start();
  await say(SESSION);
  await say({ ...SESSION, at: 90000 });
  await say({ app: 'com.home', screen: 'com.home/.Home', home: true, sound: 2, at: 0 });
  await say({ apps: true });
  assert.deepEqual([fronts, playing.at(-1), changes()], [[[undefined, 'com.movies'], ['com.movies', 'com.home']], null, 1]);
  assert.equal(playbackOf({}, ''), null);
});

test('if it goes down while Android is on, it comes back; if it never worked, it does not insist', async () => {
  const { playback, playing, procs, say } = device();
  await playback.start();
  await say(SESSION);
  procs[0].emit('exit', 1);
  assert.equal(playing.at(-1), null);
  await sleep(120);
  assert.equal(procs.length, 2);
  procs[1].emit('exit', 1);
  await sleep(120);
  assert.equal(procs.length, 2);
});
