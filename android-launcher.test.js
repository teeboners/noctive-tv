const test = require('node:test');
const assert = require('node:assert/strict');
const { componentFrom, crashFor, launchApp } = require('./android-launcher');

const pkg = 'com.example.app';
const component = `${pkg}/.MainActivity`;
const crash = (time = 101, name = pkg) => [
  `${time}.000 123 123 E AndroidRuntime: FATAL EXCEPTION: main`,
  `${time}.000 123 123 E AndroidRuntime: Process: ${name}, PID: 123`,
  `${time}.000 123 123 E AndroidRuntime: java.lang.UnsatisfiedLinkError: JniBridge.ia()`,
].join('\n');

function device({ mobile = false, output = 'Status: ok', log = '', running = true } = {}) {
  const calls = [];
  const adb = async (args) => {
    calls.push(args);
    if (args.includes('resolve-activity')) return mobile && args.includes('android.intent.category.LEANBACK_LAUNCHER')
      ? 'No activity found' : `priority=0\n${component}`;
    if (args.includes('date')) return '100';
    if (args.includes('start')) return output;
    if (args[0] === 'logcat') return log;
    if (args.includes('pidof')) { if (!running) throw new Error('no process'); return '123'; }
    throw new Error(`Unexpected command: ${args}`);
  };
  return { calls, adb };
}
const options = { sleep: async () => {}, observeMs: 2000 };

test('resolves mobile launcher when no TV entry exists', async () => {
  const { calls, adb } = device({ mobile: true });
  assert.equal((await launchApp(adb, pkg, options)).opened, true);
  assert.equal(calls.filter((a) => a.includes('resolve-activity')).length, 2);
  assert.ok(calls.some((a) => a.includes(component) && a.includes('-W') && a.includes('--activity-task-on-home')));
});

test('does not report success for an am error with exit code zero', async () => {
  const { adb } = device({ output: 'Error type 3\nError: Activity class does not exist.' });
  await assert.rejects(launchApp(adb, pkg, options), /Android couldn’t open/);
});

test('detects a native crash even when am start returned ok', async () => {
  const { adb } = device({ log: crash() });
  await assert.rejects(launchApp(adb, pkg, options), (error) => {
    assert.match(error.message, /native library/);
    assert.match(error.detail, /JniBridge/);
    return true;
  });
});

test('ignores historical crashes and crashes in another app', async () => {
  assert.equal(crashFor(crash(50), pkg, 100), '');
  assert.equal(crashFor(crash(101, 'com.other.app'), pkg, 100), '');
  const { adb } = device({ log: crash(50) });
  assert.equal((await launchApp(adb, pkg, options)).opened, true);
});

test('reports an app that disappears without a Java crash', async () => {
  const { adb } = device({ running: false });
  await assert.rejects(launchApp(adb, pkg, options), /closed before/);
});

test('shows the app as soon as it starts, before watching for crashes', async () => {
  const order = [];
  const { adb } = device();
  await launchApp((args) => { if (args[0] === 'logcat') order.push('watch'); return adb(args); }, pkg,
    { ...options, onStarted: async () => { order.push('show'); } });
  assert.deepEqual(order, ['show', 'watch', 'watch']);
});

test('an official app that is not installed opens its Play Store page', async () => {
  const { calls, adb } = device();
  const missing = (args) => (args.includes('resolve-activity') ? Promise.resolve('No activity found') : adb(args));
  const result = await launchApp((args) => { calls.push(args); return missing(args); }, 'com.spotify.tv.android', { ...options, store: true });
  assert.equal(result.store, true);
  assert.ok(calls.some((a) => a.includes('market://details?id=com.spotify.tv.android') && a.includes('com.android.vending')));
  assert.ok(calls.some((a) => a.includes('pidof') && a.includes('com.android.vending')));
});

test('stops watching an app that no longer matters, even if it crashes or closes', async () => {
  for (const what of [{ log: crash() }, { running: false }]) {
    const { calls, adb } = device(what);
    await launchApp(adb, pkg, { ...options, current: () => false });
    assert.ok(!calls.some((a) => a[0] === 'logcat'));
  }
  // and also when it stops mattering halfway through
  let looks = 0;
  const { adb } = device({ running: false });
  await launchApp(adb, pkg, { ...options, current: () => ++looks < 3 });
});

test('refuses missing launcher and invalid package without starting anything', async () => {
  assert.equal(componentFrom('No activity found', pkg), undefined);
  await assert.rejects(launchApp(async () => 'No activity found', pkg, options), /screen to open/);
  await assert.rejects(launchApp(() => assert.fail('must not run'), 'com.app;reboot', options), /Invalid/);
});
