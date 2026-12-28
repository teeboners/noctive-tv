const { execFile } = require('node:child_process');
const { t } = require('./i18n');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createAdb(executable, serial, timeout = 30000) {
  return (args) => new Promise((resolve, reject) => {
    execFile(executable, ['-s', serial, ...args], {
      windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error([stdout, stderr, error.message].filter(Boolean).join('\n').trim()));
      else resolve(stdout.trim());
    });
  });
}

function componentFrom(output, pkg) {
  return output.split(/\r?\n/).map((line) => line.trim())
    .find((line) => line.startsWith(`${pkg}/`) && /^[\w.$]+\/[\w.$]+$/.test(line));
}

// Select only this app's new Java crash. Old crashes must not taint a later launch.
function crashFor(log, pkg, since) {
  const lines = log.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes(`Process: ${pkg}, PID:`)) continue;
    const stamp = Number(lines[i].trim().split(/\s+/)[0]);
    if (!Number.isFinite(stamp) || stamp < since) continue;
    const pid = lines[i].match(/PID:\s*(\d+)/)?.[1];
    return lines.slice(Math.max(0, i - 1)).filter((line) => {
      const fields = line.trim().split(/\s+/);
      return fields[1] === pid && line.includes('AndroidRuntime');
    }).join('\n');
  }
  return '';
}

function crashMessage(crash) {
  if (/UnsatisfiedLinkError|dlopen failed/.test(crash)) {
    return t('The app crashed while loading a native library. This version of the APK doesn’t work on this virtual TV. Look for a compatible version from its developer; changing permissions won’t fix this.');
  }
  if (/SecurityException/.test(crash)) return t('Android blocked something the app tried to do. Check the permission named in the error details.');
  return t('The app crashed while starting. Check the error details, or try another compatible version from its developer.');
}

const PLAY_STORE = 'com.android.vending';

// onStarted is called as soon as Android opens the app, to show it without waiting; then the app is watched for a few seconds in
// case it crashes, unless current() says that it no longer matters. With store, an app that is not installed opens its Play Store page.
async function launchApp(adb, pkg, { sleep = wait, observeMs = 4000, onStarted = () => {}, store = false, current = () => true } = {}) {
  if (!/^[\w]+(?:\.[\w]+)+$/.test(pkg)) throw new Error('Invalid package');
  let component;
  for (const category of ['LEANBACK_LAUNCHER', 'LAUNCHER']) {
    const resolved = await adb(['shell', 'cmd', 'package', 'resolve-activity', '--brief',
      '-a', 'android.intent.action.MAIN', '-c', `android.intent.category.${category}`, '-p', pkg]);
    component = componentFrom(resolved, pkg);
    if (component) break;
  }
  if (!component && !store) throw new Error(t('This app doesn’t have a screen to open. Make sure it’s still installed and that it’s a complete app.'));
  const intent = component ? ['-a', 'android.intent.action.MAIN', '-n', component]
    : ['-a', 'android.intent.action.VIEW', '-d', `market://details?id=${pkg}`, '-p', PLAY_STORE];
  const opened = component ? pkg : PLAY_STORE;

  // Use the device clock: the emulator and Windows can have different dates.
  const since = Number(await adb(['shell', 'date', '+%s'])) || Infinity;
  // on top of the home screen: going back from the app leads to the TV menu, and not to another app that was left open
  const output = await adb(['shell', 'am', 'start', '-W', '--activity-task-on-home', ...intent]);
  if (/Error:|Error type \d|Exception|Status:\s*(?!ok\b)\S+/i.test(output)) {
    throw new Error(`${t('Android couldn’t open the app:')}\n${output}`);
  }
  async function observe() {
    let pid = '';
    for (let elapsed = 0; elapsed < observeMs; elapsed += 1000) {
      await sleep(1000);
      if (!current()) return;
      const crash = crashFor(await adb(['logcat', '-b', 'crash', '-d', '-t', '200', '-v', 'epoch']), opened, since);
      if (crash) {
        const error = new Error(crashMessage(crash));
        error.detail = crash;
        error.component = component;
        throw error;
      }
      pid = await adb(['shell', 'pidof', opened]).catch(() => '');
    }
    if (!pid && current()) throw new Error(t('The app closed before showing anything. It may need a different version. There was no recent Java error.'));
  }
  await Promise.all([onStarted(), observe()]);
  return { opened: true, component, store: !component };
}

module.exports = { createAdb, componentFrom, crashFor, launchApp };
