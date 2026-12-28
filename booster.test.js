const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createBooster } = require('./booster');

// a fake Android that writes down what it is sent; ready: the effect could be created
function device({ ready = true } = {}) {
  const pushed = [], procs = [];
  const boost = createBooster({
    apk: 'no-keyboard.apk',
    adb: async (args) => { pushed.push(args); },
    adbSpawn(args) {
      const proc = Object.assign(new EventEmitter(), { args, got: '', stdout: new EventEmitter(), stderr: new EventEmitter() });
      proc.stdin = Object.assign(new EventEmitter(), { write(text) { proc.got += text; } });
      procs.push(proc);
      setImmediate(() => {
        if (ready) return proc.stdout.emit('data', 'ready\n');
        proc.stderr.emit('data', 'java.lang.RuntimeException: no effect\n\tat android.media…');
        proc.emit('exit', 1);
      });
      return proc;
    },
  });
  return { boost, pushed, procs };
}

test('with no boost, nothing runs on Android', async () => {
  const { boost, pushed, procs } = device();
  await boost(0);
  assert.deepEqual([pushed.length, procs.length], [0, 0]);
});

test('starts only once, even if the slider moves while it starts, and gets the changes in order', async () => {
  const { boost, pushed, procs } = device();
  await Promise.all([boost(1), boost(7.5), boost(15)]);
  await boost(0); // it is also told to go back to normal
  assert.deepEqual([pushed.length, procs.length, procs[0].got], [1, 1, '100\n750\n1500\n0\n']);
});

test('if Android shut down, the next change starts it again', async () => {
  const { boost, procs } = device();
  await boost(10);
  procs[0].emit('exit', 0);
  await boost(12);
  assert.deepEqual(procs.map((p) => p.got), ['1000\n', '1200\n']);
});

test('if Android refuses, it says why and can be tried again', async () => {
  const { boost, procs } = device({ ready: false });
  await assert.rejects(boost(10), { message: 'Android wouldn’t let the sound be boosted. java.lang.RuntimeException: no effect' });
  await assert.rejects(boost(10));
  assert.equal(procs.length, 2);
});

test('nothing out of range reaches Android', async () => {
  const { boost, procs } = device();
  for (const bad of [-1, 21, NaN, undefined, '15; reboot']) await assert.rejects(boost(bad), /Invalid/, String(bad));
  assert.equal(procs.length, 0);
});
