const { app, BrowserWindow, ipcMain, dialog, session, shell, clipboard, powerSaveBlocker } = require('electron');
const { exec, spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { allowInFirewall, enableVirtualization } = require('./admin');
const { createAdb, launchApp } = require('./android-launcher');
const { createBooster } = require('./booster');
const { findDevices, castTo, serveTv, lanAddress } = require('./cast');
const android = require('./components');
const { LANGUAGES, setTexts, t, en } = require('./i18n');
const { createPlayback } = require('./playback');
const router = require('./router');
const { MAX_PEOPLE, LIMITS, serveRoom } = require('./room');
const { startControl, startAudio } = require('./scrcpy');
const tunnel = require('./tunnel');
const updater = require('./updater');

const { SDK, ADB, SERIAL, TAR } = android;
// On a PC that had Mi Smart TV (this app's former name), it keeps that one's settings and downloads, along with its Android.
if (android.FORMER && !app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'simulador-gtv'));
// only one TV open: two at once would fight over the same Android
if (!app.requestSingleInstanceLock()) app.exit();

let win;

// ---- Language ----

// chosen in the installer, which writes this file, or in Personalize; without it, English
const LANGUAGE_FILE = path.join(process.env.LOCALAPPDATA, 'NoctiveTV', 'language.txt');
let language = 'en', texts = {};
function useLanguage(code) {
  language = Object.hasOwn(LANGUAGES, code) ? code : 'en';
  texts = language === 'en' ? {} : require(`./locales/${language}.json`);
  setTexts(texts);
}
try { useLanguage(fs.readFileSync(LANGUAGE_FILE, 'utf8').trim()); } catch { /* not chosen yet */ }
app.commandLine.appendSwitch('lang', language === 'en' ? 'en-US' : language); // what Chromium writes itself, like the file picker's button
ipcMain.on('language', (e) => { e.returnValue = { language, texts, version: app.getVersion() }; });
ipcMain.handle('language:set', (_e, code) => {
  useLanguage(code);
  fs.mkdirSync(path.dirname(LANGUAGE_FILE), { recursive: true });
  fs.writeFileSync(LANGUAGE_FILE, language);
  return texts;
});

const run = (cmd) => new Promise((resolve, reject) =>
  exec(cmd, { windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, out, errOut) => err ? reject(new Error(errOut || err.message)) : resolve(out.trim())));
const adb = (args) => run(`"${ADB}" -s ${SERIAL} ${args}`);
const adbArgs = createAdb(ADB, SERIAL);
// status checks with a short limit: if Android does not answer, the TV is not left waiting
const adbQuick = createAdb(ADB, SERIAL, 8000);
const adbSpawn = (args) => spawn(ADB, ['-s', SERIAL, ...args], { windowsHide: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (channel, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args); };
const toast = (msg) => send('toast', msg);

async function isBooted() {
  try { return (await adbQuick(['shell', 'getprop', 'sys.boot_completed'])) === '1'; } catch { return false; }
}

// alwaysOnTop for a moment: Windows does not let focus() alone take the focus from another app
function focusTv() { win.setAlwaysOnTop(true); win.focus(); win.setAlwaysOnTop(false); }

// ---- Android inside the window ----

// where the window gets the picture from: the emulator's channel, protected by a key, and the file they share
const imageSource = () => ({ ...android.runningEmulator(), height: hardware().height, file: path.join(app.getPath('temp'), 'noctive-tv') });

// The mouse and the keyboard: one connection for as long as Android is on. It takes most of a second to open, so it is ready before any
// app is on screen, and going back to the menu does not close it.
let control = null;
const connect = () => (control ??= startControl({ adb: adbArgs, adbSpawn, onEnd: () => { control = null; if (view) lostAndroid(); } })
  .catch((error) => { control = null; throw error; }));

let view = false; // Android is on screen
let wentHome = false; // the last app closed by itself and Android's home screen came up
async function showAndroid() {
  if (view) return;
  view = true;
  send('android:show', imageSource());
  try { await connect(); } catch (error) {
    if (view) closeAndroid();
    throw error;
  }
}
function closeAndroid() {
  view = false;
  send('android:hide');
}
function lostAndroid() { closeAndroid(); toast(t('The picture from Android cut out. Open the app again.')); }
ipcMain.on('android:lost', () => {
  if (view) lostAndroid();
  stopCast(t('the picture from Android cut out.'));
});

// the app bar: Back and the arrows go to Android; Menu leaves the app open, and Close app stops it
const ANDROID_KEYS = { back: 4, up: 19, down: 20, left: 21, right: 22, ok: 23 };
ipcMain.handle('android:action', async (_e, k) => {
  if (k === 'back') opening = null;
  if (Object.hasOwn(ANDROID_KEYS, k)) return (await connect()).key(ANDROID_KEYS[k]);
  const { app: front, home } = playback.front();
  opening = null;
  closeAndroid();
  if (k === 'kill' && front && !home) await adbArgs(['shell', 'am', 'force-stop', front]).catch(() => {});
});
// playback keys go to playback.js, which knows how each app takes them; everything else goes straight to Android
function input(ev) {
  if (ev?.t === 'seek') return playback.seek(ev.to);
  if (ev?.code === ANDROID_KEYS.back) opening = null;
  if (ev?.t !== 'key' || !playback.takes(ev.code)) return connect().then((c) => c.input(ev), () => {});
  if (!ev.up) playback.press(ev.code, ev.repeat);
}
ipcMain.on('android:input', (_e, ev) => input(ev));
ipcMain.handle('android:paste', async () => (await connect()).text(clipboard.readText()));
// keys that a device watching through the link can press: the ones on the bar, the ones for typing, and the playback ones. No others:
// turning off the screen, for example, would leave the TV black
const REMOTE_KEYS = new Set([...Object.values(ANDROID_KEYS), 66, 67, 112, 122, 123, 92, 93]);

// ---- Turning Android on and off ----

// The TV's own APK (android/ folder), with the empty keyboard, the app reader, the volume boost, and the playback. Android insists on an
// active keyboard, and Google's one for TV pops up on screen even with a physical one. With this, nothing shows up and you type on the PC's.
const OWN_APK = path.join(__dirname, 'android', 'no-keyboard.apk').replace('app.asar', 'app.asar.unpacked');
const OWN_PKG = 'noctivetv.nokeyboard', FORMER_PKG = 'mismarttv.sinteclado'; // Mi Smart TV's Android already has its own
async function useOwnKeyboard() {
  const installed = (await adbArgs(['shell', 'pm', 'list', 'packages'])).split(/\s+/), has = (pkg) => installed.includes(`package:${pkg}`);
  if (!has(FORMER_PKG) && !has(OWN_PKG)) await adbArgs(['install', '-r', OWN_APK]);
  const keyboard = has(FORMER_PKG) ? `${FORMER_PKG}/.SinTeclado` : `${OWN_PKG}/.NoKeyboard`;
  await adbArgs(['shell', `ime enable ${keyboard}; ime set ${keyboard}`]);
}

// Android's media volume all the way up: the PC's volume controls it (or the other TV's when casting)
const FULL_VOLUME = 'cmd audio set-volume 3 15';
const boost = createBooster({ adb: adbArgs, adbSpawn, apk: OWN_APK });
ipcMain.handle('android:boost', (_e, db) => boost(db));

const SYSTEM_DIALOGS = ['permissioncontroller', 'packageinstaller'];
const playback = createPlayback({
  adb: adbArgs, adbSpawn, apk: OWN_APK, isOn: isBooted,
  onPlaying: (now) => send('android:playing', now),
  onAppsChanged: () => send('apps-changed'),
  onFront(front, before) {
    casting?.server.idle?.(front.home);
    if (view && front.home && !before.home) { // the app closed: back to the TV menu
      wentHome = true;
      closeAndroid();
    }
    // with Android hidden, a permission request or system message goes unseen and the app looks stuck: it is shown automatically
    if (view || opening || !SYSTEM_DIALOGS.some((dialog) => front.app.includes(dialog))) return;
    toast(t('Android is asking you something. Answer it on the screen.'));
    showAndroid().catch(() => {});
  },
});

// Developer mode, installing from any source, and Play Protect off, so that apps from outside the Play Store install without questions.
// The TV never goes to sleep either (asleep it stays black and it looks like Android won't load), and goes from one screen to the next in
// half the time.
// No Google layout: Google TV's home screen is off (Android's fallback screen is left, which is detected as home just the same) and the
// empty keyboard is on
let unlocked = false;
const unlockInstalls = async () => {
  unlocked = true;
  await adbArgs(['shell', 'settings put global development_settings_enabled 1; settings put global package_verifier_enable 0; ' +
    'settings put global verifier_verify_adb_installs 0; settings put secure install_non_market_apps 1; ' +
    'svc power stayon true; settings put system screen_off_timeout 2147483647; settings put secure sleep_timeout -1; ' +
    'settings put secure attentive_timeout -1; pm disable-user --user 0 com.google.android.tvlauncher; ' +
    'settings put global window_animation_scale 0.5; settings put global transition_animation_scale 0.5; ' +
    `input keyevent KEYCODE_WAKEUP; ${FULL_VOLUME}`]).catch(() => {});
  await useOwnKeyboard().catch(() => {});
};

const HARDWARE_FILE = path.join(app.getPath('userData'), 'hardware.json');
const FORMER_HARDWARE_FILE = path.join(app.getPath('userData'), 'rendimiento.json'); // Mi Smart TV's
function hardware() {
  let saved = null; // not chosen yet: the recommended settings
  for (const file of [FORMER_HARDWARE_FILE, HARDWARE_FILE]) try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* there is none */ }
  return android.validHardware(saved, android.thisPc());
}

let androidStarting = null;
function startAndroid() {
  if (!androidStarting) androidStarting = bootAndroid().finally(() => { androidStarting = null; });
  return androidStarting;
}
async function bootAndroid() {
  // without the picture key, it is an Android that this version of the TV did not open: it could not be shown
  if (!(await isBooted()) || !android.runningEmulator()?.token) {
    unlocked = false;
    await stopAndroid(); // an earlier one that no longer answers keeps another from starting
    try { await launchEmulator(); } catch { // the second time, from scratch; if that fails too, explain why
      await stopAndroid();
      await launchEmulator().catch(explainFailure);
    }
  }
  if (!unlocked) await unlockInstalls();
  playback.start();
  connect().catch(() => {}); // if it fails, it is tried again when an app is shown
}
let emu = null;
async function launchEmulator() {
  if (closing) return new Promise(() => {}); // the TV is shutting down: there is no one to tell
  const hw = hardware();
  const limit = android.firstBoot() ? 600 : 180; // seconds; the first start sets up the whole system
  android.prepareAvd(hw);
  // what the emulator says goes to a file, to know what happened if it does not start
  const logFile = path.join(app.getPath('userData'), 'Diagnostics', 'emulator.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, 'w');
  // not "detached": separated from the TV, the emulator does not inherit a hidden console and Windows opened a black window for it
  emu = spawn(android.EMULATOR, android.emulatorArgs(hw), { windowsHide: true, stdio: ['ignore', out, out], env: android.emulatorEnv(hw) });
  fs.closeSync(out);
  let exited = false;
  emu.once('exit', () => { exited = true; }).once('error', () => { exited = true; });
  for (const start = Date.now(); Date.now() - start < limit * 1000;) {
    await sleep(1000);
    if (await isBooted()) return;
    if (closing) return new Promise(() => {});
    if (exited) throw new Error(emulatorFailure(fs.readFileSync(logFile, 'utf8')));
  }
  throw new Error(t('Android TV took too long to start.'));
}
function emulatorFailure(log) {
  if (/WHPX: Failed to setup partition/.test(log)) {
    // seen with EA FC open: its anti-cheat blocks new virtual machines (the ones already running kept going)
    return t('Windows wouldn’t let the virtual TV start (“access denied”). A game with anti-cheat software, like EA FC, can cause this while it’s open. Close it and open Noctive TV again. If you don’t have one open, restart the PC.');
  }
  const errors = log.split(/\r?\n/).filter((l) => /ERROR|FATAL/.test(l)).slice(-3).join('\n');
  return t('The virtual TV shut down while starting.') + (errors ? `\n${errors}` : '');
}
async function explainFailure(error) {
  const problem = await android.virtualizationProblem();
  if (!problem) throw error;
  if (problem === 'bios') throw new Error(t('Virtualization is turned off in this PC’s BIOS (it’s called VT-x on Intel and SVM on AMD). Turn it on and open the TV again.'));
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', title: 'Noctive TV', message: t('Windows virtualization needs to be turned on'), buttons: [t('Turn it on'), t('Not now')], cancelId: 1,
    detail: t('Android needs it to run. Windows will ask for administrator permission, and then you’ll have to restart the PC.'),
  });
  const code = response === 0 ? await enableVirtualization() : 1;
  throw new Error(code === 0 || code === 3010 ? t('Virtualization is now on. Restart the PC and open the TV again.')
    : t('Android can’t start while Windows virtualization is off.'));
}

// The emulator's port answers as long as it is open, even if Android is frozen.
const emulatorOpen = () => new Promise((resolve) => {
  const s = net.connect(android.PORT, '127.0.0.1', () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
});
// Shuts Android down completely. First it saves whatever is pending and asks nicely; if that does not work, it is forced to close.
async function stopAndroid() {
  if (await emulatorOpen()) {
    if (await isBooted()) await adbQuick(['shell', 'sync']).catch(() => {});
    await adbQuick(['emu', 'kill']).catch(() => {});
    for (let i = 0; i < 40 && await emulatorOpen(); i++) await sleep(250);
    // only the emulator holding our port: there may be others open, from Android Studio
    if (await emulatorOpen()) await run(`powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${android.PORT} -State Listen | ForEach-Object { Get-Process -Id $_.OwningProcess } | Where-Object Name -like 'qemu-system*' | Stop-Process -Force"`).catch(() => {});
  } else if (emu?.exitCode === null) await run(`taskkill /T /F /PID ${emu.pid}`).catch(() => {}); // just launched: it has not opened its port yet
}
async function restartAndroid() {
  stopCast();
  opening = null; // it was not the app that failed
  closeAndroid();
  await stopAndroid();
  await startAndroid(); // if it happened to be starting, that attempt sees it was shut down and starts over by itself
}

ipcMain.handle('android:start', () => startAndroid());
ipcMain.handle('android:restart', () => restartAndroid());

// first time on a PC without Android: it is downloaded from Google once the person accepts its license, in the installer or on the TV
ipcMain.handle('setup:missing', () => {
  const size = android.missingParts().reduce((sum, part) => sum + part.size, 0);
  return size && { size, accepted: android.licenseAccepted() };
});
ipcMain.handle('setup:install', () => android.install((progress) => send('setup:progress', progress)));

async function gpuName() {
  const { auxAttributes } = await app.getGPUInfo('complete').catch(() => ({}));
  // "ANGLE (NVIDIA, NVIDIA GeForce … (0x0000….) Direct3D11 …)"
  return auxAttributes?.glRenderer?.match(/^ANGLE \([^,]+, (.+?) (?:\(0x|Direct3D)/)?.[1] ?? '';
}
ipcMain.handle('hw:get', async () => {
  const pc = android.thisPc();
  return { pc: { ...pc, gpu: await gpuName() }, options: android.hardwareOptions(pc), recommended: android.recommended(pc), current: hardware() };
});
ipcMain.handle('hw:set', async (_e, values) => {
  fs.writeFileSync(HARDWARE_FILE, JSON.stringify(android.validHardware(values, android.thisPc())));
  await restartAndroid();
});

// ---- Apps ----

// The app being opened, until it is clear that it does not crash. Picking another one takes its place, and Back or Menu end the watch: if
// it closes after that, it was on purpose.
let opening = null;
async function launchPackage(pkg, store) {
  const mine = opening = {}, current = () => opening === mine;
  wentHome = false;
  try {
    await startAndroid();
    if (!current()) return;
    send('android:app', pkg); // before any sound: each app has its own boost
    if (playback.front().app === pkg) return await showAndroid(); // it was left open: there is nothing to wait for
    const result = await launchApp(adbArgs, pkg, { onStarted: () => current() && showAndroid(), store, current });
    if (current() && wentHome) toast(t('The app closed right after opening. It may not work on this TV, or it may refuse to run on a virtual one.'));
    return result;
  } catch (error) {
    if (!current()) return;
    closeAndroid();
    const dir = path.join(app.getPath('userData'), 'Diagnostics');
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${pkg}.txt`),
        `${new Date().toISOString()}\n${pkg}\n${error.component || ''}\n${error.message}\n\n${error.detail || ''}`, 'utf8');
    } catch { /* Failing to save must not hide the app's own error. */ }
    throw new Error([error.message, error.detail && `${t('Details from Android:')}\n${error.detail.split('\n').slice(0, 4).join('\n')}`].filter(Boolean).join('\n\n'));
  } finally { if (current()) opening = null; }
}

ipcMain.handle('win:fullscreen', () => win.setFullScreen(!win.isFullScreen()));
ipcMain.handle('app:quit', () => win.close());
// store: it is an official app; if it is not installed, its Play Store page opens
async function openApp(pkg, store) {
  if (!/^[\w.]+$/.test(pkg)) throw new Error('Invalid package');
  return launchPackage(pkg, store === true);
}
ipcMain.handle('android:launch', (_e, pkg, store) => openApp(pkg, store));

// The last list is saved to show the apps as soon as the TV opens, while Android starts
const APPS_FILE = path.join(app.getPath('userData'), 'apps.json');
const savedApps = () => { try { return JSON.parse(fs.readFileSync(APPS_FILE, 'utf8')); } catch { return null; } };
ipcMain.handle('android:savedApps', savedApps);
ipcMain.handle('android:apps', async () => {
  if (!(await isBooted())) return null; // Android is off: not the same as having no apps
  await adbArgs(['push', OWN_APK, '/data/local/tmp/noctivetv.apk']);
  const out = await adbArgs(['shell', 'CLASSPATH=/data/local/tmp/noctivetv.apk app_process / noctivetv.nokeyboard.Apps']);
  // the empty keyboard belongs to the TV: it is not an app to open
  const apps = out.split(/\r?\n/).map((line) => line.split('\t')).filter((c) => c.length === 4 && c[0] !== OWN_PKG && c[0] !== FORMER_PKG)
    .map(([pkg, version, label, png]) => ({ pkg, version, label, img: `data:image/png;base64,${png}` }))
    .sort((a, b) => a.label.localeCompare(b.label));
  fs.writeFileSync(APPS_FILE, JSON.stringify(apps));
  // no install restrictions: any app the person installed can install APKs (unknown sources)
  adbArgs(['shell', 'for p in $(pm list packages -3 | cut -d: -f2); do cmd appops set $p REQUEST_INSTALL_PACKAGES allow; done']).catch(() => {});
  return apps;
});

// each app's menu (right-click its icon), like "App info" on a smart TV.
// No "Clear cache": on this Android, adb lacks the permission (INTERNAL_DELETE_CACHE_FILES) and the request never gets an answer.
const APP_ACTIONS = {
  stop: (pkg) => ['shell', 'am', 'force-stop', pkg],
  clearData: (pkg) => ['shell', 'pm', 'clear', pkg],
  uninstall: (pkg) => ['uninstall', pkg],
};
ipcMain.handle('android:appAction', async (_e, pkg, action) => {
  if (!/^[\w.]+$/.test(pkg) || !Object.hasOwn(APP_ACTIONS, action)) throw new Error('Invalid action');
  const out = await adbArgs(APP_ACTIONS[action](pkg)); // limited to 30 s: if Android does not answer, the person is told
  if (/Failure|Failed|Error/.test(out)) throw new Error(out);
  if (action === 'uninstall') send('apps-changed');
});

// ---- Casting to another device ----

// a watch party uploads one picture per person: 4 Mb/s at 30 frames per second, and twice that at 60
const ROOM_BITRATE = 4e6;

// A party can be shared in three ways: over your own internet (ip), through a Cloudflare link (url), or on your network (lan).
// With ip and lan it listens on a fixed port, so the one opened by hand on the router works for every party; with url it listens only
// inside the PC, and people outside come in through the tunnel.
const ROOM_PORT = 8098;
const ROOM_WAYS = ['ip', 'url', 'lan'];
// Opens the way in: returns the link, the notes for the host ([text, params], translated in the window), and how to close it. onCut:
// the tunnel dropped.
async function shareRoom({ code, port }, way, onCut) {
  if (way === 'url') {
    const link = await tunnel.openTunnel(port, onCut);
    return { link: `${link.url}/${code}`, notes: [], close: link.close };
  }
  const lanIp = await lanAddress(), home = `http://${lanIp}:${ROOM_PORT}/${code}`;
  if (way === 'lan') return { link: home, notes: [[en('Only people on your own network can join, over Wi-Fi or cable.')]] };
  const notes = [];
  // at the same time: without UPnP, looking for the router takes 2.5 s. If the public IP then fails, the port is not left open on the router
  const opening = router.openPort(ROOM_PORT).catch((error) => { notes.push([error.message]); return null; });
  const ip = await router.publicIp().catch(async (error) => { await (await opening)?.close(); throw error; });
  const opened = await opening;
  if (opened) notes.push([en('Your router opened port {port} by itself.'), { port: ROOM_PORT }]);
  else {
    const gateway = await router.defaultGateway();
    notes.push([en('Your router didn’t open the port by itself (it has no UPnP, or it’s turned off). Go to its settings{address} and forward TCP port {port} to this PC ({ip}). You only have to do it once, and it works for every party.'),
      { address: gateway ? ` (http://${gateway})` : '', port: ROOM_PORT, ip: lanIp }]);
  }
  // the router is not directly on the internet: there is another router in front, or the provider shares its IP (CGNAT)
  if (opened?.external && opened.external !== ip) {
    notes.push([en('Your router’s IP is {router}, but the internet sees you as {ip}. There’s another router in front of it, or your provider shares the address. Either way, people outside can’t get in.'),
      { router: opened.external, ip }]);
  }
  notes.push([en('At home, use {link}. Many routers don’t let you use the public IP from inside.'), { link: home }],
    [en('Anyone with the link can see your public IP, and the connection isn’t encrypted. Don’t use a password you use anywhere else.')]);
  return { link: `http://${ip}:${ROOM_PORT}/${code}`, notes, close: opened?.close };
}

// how each browser that is watching is doing (stalls, video cushion): if something looks or sounds bad, this says what happened
const CAST_LOG = path.join(app.getPath('userData'), 'Diagnostics', 'casting.log');
const logHealth = (browser, data) => fs.appendFile(CAST_LOG, `${new Date().toISOString()} ${JSON.stringify(data)} ${browser}\n`, () => {});

let casting = null; // { name, link, room, server, viewers, audio, both, receiver, awake, share }
const showCast = () => send('cast:state', casting && { name: casting.name, link: casting.link, room: casting.room, viewers: casting.viewers.size, both: casting.both });

// both: the sound comes out there and on the PC too; otherwise, only there
function startSound(c) {
  let first = true;
  return startAudio({ adb: adbArgs, adbSpawn, dup: c.both, onPcm(pcm) {
    // this output has its own volume (it starts at 3 out of 15), and Android only switches to it once it starts sending sound
    if (first) adbQuick(['shell', FULL_VOLUME]).catch(() => {});
    first = false;
    send('cast:audio', pcm);
  } }).catch((error) => { toast(t('Casting without sound: {reason}', { reason: error.message })); return null; });
}

// Works with any app: it sends what Android shows and plays. Each device watching asks for the video on its own; while there is at least
// one, the sound comes out there and not on the PC, unless it is wanted on both sides (at a party it always is: the host watches along).
// room: { max, password, way } for a watch party, with chat; without room, the video is for the home network.
async function openCast(name, ip, room) {
  await startAndroid();
  // a party by url listens only inside the PC; one over your internet opens only its own port to any address
  if (!room || room.way === 'lan') await allowInFirewall(process.execPath);
  if (room?.way === 'ip') await allowInFirewall(process.execPath, ROOM_PORT);
  if (room) stopCast(); // the last one lets go of the fixed port before the new one opens
  const c = { name, viewers: new Set(), both: Boolean(room) };
  const viewers = {
    onViewer(id, options) {
      c.viewers.add(id);
      send('cast:viewer', id, imageSource(), { ...options, ...(room && { videoBitsPerSecond: ROOM_BITRATE, fps: room.fps }) });
      c.audio ??= startSound(c);
      if (casting === c) showCast();
    },
    onLeave(id, left) {
      c.viewers.delete(id);
      send('cast:viewer-left', id);
      if (casting === c) showCast();
      if (left) return;
      c.audio?.then((audio) => audio?.stop());
      c.audio = null;
    },
  };
  // The home link controls the TV as well (a party does not: guests only watch).
  const remote = {
    input(events) { for (const ev of events) if (ev?.t !== 'key' || playback.takes(ev.code) || REMOTE_KEYS.has(ev.code)) input(ev); },
    async apps() { return { apps: savedApps() ?? [], open: !playback.front().home }; },
    async open(pkg) { await openApp(pkg); },
    health: logHealth,
  };
  fs.mkdirSync(path.dirname(CAST_LOG), { recursive: true });
  fs.writeFileSync(CAST_LOG, ''); // only the last cast matters
  if (!room) c.server = await serveTv({ ...viewers, remote });
  else {
    const url = room.way === 'url';
    c.server = await serveRoom({ max: room.max, password: room.password, ...viewers, onHealth: logHealth,
      onEvent: (event) => send('room:event', event), proxied: url, direct: room.way === 'lan', ...(!url && { host: '0.0.0.0', port: ROOM_PORT }) });
    try {
      c.share = await shareRoom(c.server, room.way, (why) => { if (casting === c) stopCast(t('the public link went down ({why}).', { why })); });
    } catch (error) {
      c.server.close();
      throw error;
    }
  }
  stopCast(); // one cast at a time: the new one replaces the last
  c.awake = powerSaveBlocker.start('prevent-app-suspension');
  casting = c;
  c.server.idle?.(playback.front().home !== false); // from here on, onFront reports it
  c.link = room ? c.share.link : ip && `http://${ip}${c.server.path}`;
  c.room = room && { max: room.max, password: Boolean(room.password), way: room.way, notes: c.share.notes };
  showCast();
  return c;
}
function stopCast(why) {
  if (!casting) return;
  const c = casting;
  casting = null;
  powerSaveBlocker.stop(c.awake);
  c.receiver?.stop();
  c.server.close();
  // half a second for the party's guests to hear that it ended; when the TV is shutting down there is no waiting, or it would stay open
  if (closing) c.share?.close?.();
  else setTimeout(() => c.share?.close?.(), 500);
  showCast();
  if (why) toast(`${t(c.name)}: ${why}`);
}
ipcMain.handle('cast:devices', () => findDevices());
ipcMain.handle('cast:start', async (_e, { host, name }) => {
  if (!net.isIPv4(host)) throw new Error('Invalid device');
  const c = await openCast(String(name));
  try {
    const receiver = await castTo({ host }, (ip) => `http://${ip}${c.server.path}/tv`, (why) => { if (casting === c) stopCast(why); });
    if (casting === c) c.receiver = receiver;
    else receiver.stop(); // it was canceled while connecting
  } catch (error) {
    if (casting === c) stopCast();
    throw new Error(`${name} ${error.message}`);
  }
});
// by link: any browser on the network can open it
ipcMain.handle('cast:link', async () => { await openCast(en('The link'), await lanAddress()); });
ipcMain.handle('cast:stop', () => stopCast());
// sound on the PC too, or only there: Android captures it differently, so it has to be asked again
ipcMain.handle('cast:both', async () => {
  const c = casting;
  if (!c) return;
  c.both = !c.both;
  showCast();
  const before = c.audio;
  (await before)?.stop();
  if (before && c.audio === before) c.audio = startSound(c);
});
ipcMain.on('cast:chunk', (_e, id, data) => casting?.server.write(id, data));
// for the ones watching directly: the window's answer to their request, and when they leave
ipcMain.on('cast:answer', (_e, id, sdp) => casting?.server.write(id, String(sdp)));
ipcMain.on('cast:gone', (_e, id) => casting?.server.gone(id));
ipcMain.on('cast:started', (_e, id, time) => casting?.server.started?.(id, Number(time)));

// Watch party: what the TV shows, with a chat, for anyone with the link. It lasts as long as it is open.
ipcMain.handle('room:open', async (_e, { max, password, way, fps } = {}) => {
  max = Number(max);
  if (!Number.isInteger(max) || max < 1 || max > MAX_PEOPLE) throw new Error('Invalid number of people');
  if (!ROOM_WAYS.includes(way)) throw new Error('Invalid way to share');
  if (fps !== 30 && fps !== 60) throw new Error('Invalid frames per second');
  password = typeof password === 'string' && password.trim() ? password : '';
  if (password.length > LIMITS.password) throw new Error(t('The password can be up to {max} characters long.', { max: LIMITS.password }));
  let shown = 0;
  if (way === 'url') {
    await tunnel.ensureCloudflared((part) => {
      if (Date.now() - shown < 500) return;
      shown = Date.now();
      toast(t('Getting the Cloudflare link ready (first time only)… {percent}%', { percent: Math.round(part * 100) }));
    });
  }
  await openCast(en('The party'), null, { max, password, way, fps });
});
ipcMain.handle('room:say', (_e, text) => casting?.server.say?.(String(text)));
ipcMain.handle('clipboard:write', (_e, text) => clipboard.writeText(String(text)));
// Windows wireless display (Miracast), for TVs without Google Cast: it shows the whole PC
ipcMain.handle('cast:wireless', () => shell.openExternal('ms-settings-connectabledevices:devicediscovery'));

// Android does not install unsigned APKs: if that is why it failed, it is signed with debug.keystore and tried again
async function installApk(file) {
  await startAndroid();
  try {
    await adb(`install -r "${file}"`);
  } catch (e) {
    if (!/NO_CERTIFICATES|no signatures|not signed/i.test(e.message)) throw e;
    const bt = path.join(SDK, 'build-tools');
    // signing uses Android's development tools, which only developers' PCs have
    if (!fs.existsSync(bt)) throw new Error(t('This APK isn’t signed, so Android won’t accept it. Look for another version.'));
    const apksigner = path.join(bt, fs.readdirSync(bt).sort().pop(), 'apksigner.bat');
    const signed = path.join(os.tmpdir(), `signed-${Date.now()}.apk`);
    const ks = path.join(os.homedir(), '.android', 'debug.keystore');
    await run(`"${apksigner}" sign --ks "${ks}" --ks-pass pass:android --ks-key-alias androiddebugkey --out "${signed}" "${file}"`);
    try { await adb(`install -r "${signed}"`); } finally { fs.rmSync(signed, { force: true }); }
  }
  return path.basename(file);
}

// .apkm/.xapk/.apks are zips with pieces: the base, the one for the TV's processor, and the language and screen ones, which do no harm
const ABI_SPLIT = /config\.(arm64_v8a|armeabi_v7a|armeabi|x86_64|x86)\.apk$/i;
async function installFile(file) {
  const entries = (await run(`"${TAR}" -tf "${file}"`).catch(() => { throw new Error(t('That file isn’t an app.')); })).split(/\r?\n/);
  if (entries.includes('AndroidManifest.xml')) return installApk(file);
  const apks = entries.filter((e) => /\.apk$/i.test(e) && !e.includes('/'));
  if (!apks.length) throw new Error(t('That file isn’t an app.'));
  await startAndroid();
  const abis = (await adb('shell getprop ro.product.cpu.abilist')).split(',').map((a) => a.trim().replace(/-/g, '_'));
  const abiOf = (n) => n.match(ABI_SPLIT)?.[1].toLowerCase();
  const best = abis.find((a) => apks.some((n) => abiOf(n) === a));
  const parts = apks.filter((n) => !abiOf(n) || abiOf(n) === best);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
  try {
    await run(`"${TAR}" -xf "${file}" -C "${dir}"`);
    await adb(`install-multiple -r ${parts.map((n) => `"${path.join(dir, n)}"`).join(' ')}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return path.basename(file);
}

// "My downloads": the files stay in DL_DIR; jobs keeps the state of whatever is downloading or installing
const APP_EXT = /\.(apk|apkm|xapk|apks)$/i;
const DL_DIR = ['Descargas', 'Downloads'].map((name) => path.join(app.getPath('userData'), name)).find((dir, i) => i || fs.existsSync(dir)); // the first is Mi Smart TV's
const jobs = new Map();
function listDownloads() {
  fs.mkdirSync(DL_DIR, { recursive: true });
  const items = fs.readdirSync(DL_DIR).map((name) => {
    const st = fs.statSync(path.join(DL_DIR, name));
    return { name, size: st.size, time: st.mtimeMs, app: APP_EXT.test(name), state: 'saved', ...jobs.get(name) };
  });
  for (const [name, j] of jobs) if (!items.some((i) => i.name === name)) items.push({ name, size: 0, time: Date.now(), app: APP_EXT.test(name), ...j });
  return items.sort((a, b) => b.time - a.time);
}
let lastSend = 0;
function setJob(name, data, throttle) {
  jobs.set(name, { ...jobs.get(name), ...data });
  if (throttle && Date.now() - lastSend < 500) return;
  lastSend = Date.now();
  send('downloads', listDownloads());
}
function startJob(name) {
  jobs.delete(name);
  setJob(name, { state: 'downloading', progress: 0, error: '' });
  send('downloads-open');
}
function progressOf(got, total) { return total ? got / total : -got; } // negative = bytes so far, when the total is unknown

async function installAndReport(file) {
  const name = path.basename(file);
  setJob(name, { state: 'installing', error: '' });
  toast(t('Installing {name}…', { name }));
  try {
    await installFile(file);
    setJob(name, { state: 'installed' });
    toast(t('{name} is installed.', { name }));
    send('apps-changed');
  } catch (e) {
    setJob(name, { state: 'error', error: e.message.slice(0, 200) });
    toast(`${name}: ${e.message.slice(0, 160)}`);
  }
}

const dlPath = (name) => {
  if (path.basename(String(name)) !== name) throw new Error('Invalid name');
  return path.join(DL_DIR, name);
};
ipcMain.handle('dl:list', () => listDownloads());
ipcMain.handle('dl:install', (_e, name) => installAndReport(dlPath(name)));
ipcMain.handle('dl:delete', (_e, name) => { fs.rmSync(dlPath(name), { force: true }); jobs.delete(name); send('downloads', listDownloads()); });
ipcMain.handle('dl:folder', () => { fs.mkdirSync(DL_DIR, { recursive: true }); return shell.openPath(DL_DIR); });

ipcMain.handle('android:installApk', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { filters: [{ name: 'Apps', extensions: ['apk', 'apkm', 'xapk', 'apks'] }] });
  return canceled ? null : installFile(filePaths[0]);
});

// The TV's own downloader: a code (AFTVnews style) or a link gets downloaded and installed; if it is a web page, the browser opens
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

async function resolveInput(input) {
  input = input.trim();
  if (/^\d{3,10}$/.test(input)) {
    const html = await (await fetch(`https://go.aftvnews.com/${input}`, { headers: { 'User-Agent': BROWSER_UA } })).text();
    const m = html.match(/window\.location\s*=\s*"([^"]+)"/);
    if (!m) throw new Error(t('Code {code} doesn’t exist. Check it and try again.', { code: input }));
    return m[1];
  }
  return /^https?:\/\//i.test(input) ? input : `https://${input}`;
}

async function downloadAndInstall(input) {
  const url = await resolveInput(input);
  const res = await fetch(url, { headers: { 'User-Agent': BROWSER_UA } });
  if (!res.ok) throw new Error(t('The server responded with error {status}.', { status: res.status }));
  if ((res.headers.get('content-type') || '').includes('text/html')) {
    res.body?.cancel();
    openBrowser(url);
    return { page: true };
  }
  const cd = res.headers.get('content-disposition') || '';
  const raw = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1] || path.basename(new URL(res.url).pathname) || 'app.apk';
  const name = decodeURIComponent(raw).replace(/[\\/:*?"<>|]/g, '_');
  fs.mkdirSync(DL_DIR, { recursive: true });
  const file = path.join(DL_DIR, name);
  const total = Number(res.headers.get('content-length')) || 0;
  startJob(name);
  const out = fs.createWriteStream(file);
  let got = 0;
  try {
    for await (const chunk of res.body) {
      got += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      setJob(name, { progress: progressOf(got, total) }, true);
    }
  } catch (e) {
    out.destroy();
    setJob(name, { state: 'error', error: t('The download got cut off') });
    throw e;
  }
  await new Promise((r) => out.end(r));
  if (APP_EXT.test(name)) await installAndReport(file);
  else setJob(name, { state: 'saved' });
  return { name };
}
ipcMain.handle('dl:start', (_e, input) => downloadAndInstall(String(input)));

// whatever the TV's browser downloads goes to "My downloads"; if it is an app, it installs itself too
function interceptDownloads() {
  session.defaultSession.on('will-download', (_e, item, wc) => {
    const name = item.getFilename();
    fs.mkdirSync(DL_DIR, { recursive: true });
    const file = path.join(DL_DIR, name);
    item.setSavePath(file);
    // the browser is a child of the TV and would cover it: it hides so the progress can be seen (closing it would stop the download)
    const page = BrowserWindow.fromWebContents(wc);
    if (page && page !== win) page.hide();
    focusTv();
    startJob(name);
    item.on('updated', () => setJob(name, { progress: progressOf(item.getReceivedBytes(), item.getTotalBytes()) }, true));
    item.once('done', (_ev, state) => {
      if (page && page !== win && !page.isDestroyed()) page.close();
      if (state !== 'completed') return setJob(name, { state: 'error', error: t('Download canceled') });
      if (APP_EXT.test(name)) installAndReport(file);
      else setJob(name, { state: 'saved' });
    });
  });
}

// any app that finishes downloading to the PC's Downloads folder installs itself on the TV
const seen = new Set();
function watchDownloads() {
  const dir = app.getPath('downloads');
  const watcher = fs.watch(dir, { recursive: true }, (_ev, name) => {
    if (!fs.existsSync(dir)) return watcher.close(); // moved or deleted: Windows would report it over and over
    if (!name || !APP_EXT.test(name)) return;
    const file = path.join(dir, name);
    if (seen.has(file)) return;
    seen.add(file);
    setTimeout(async () => { // gives the file time to finish being written
      if (fs.existsSync(file)) await installAndReport(file);
      seen.delete(file);
    }, 3000);
  }).on('error', () => {}); // its drive is gone
}

function openBrowser(url) {
  const w = new BrowserWindow({ parent: win, fullscreen: win.isFullScreen(), width: 1280, height: 720, autoHideMenuBar: true });
  w.webContents.setUserAgent(BROWSER_UA);
  w.webContents.on('before-input-event', (ev, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { ev.preventDefault(); w.close(); }
  });
  w.loadURL(url);
}
ipcMain.handle('web:open', (_e, url) => {
  if (!/^https:\/\//.test(url)) throw new Error('Invalid URL');
  openBrowser(url);
});

// ---- New versions ----

let update = null; // the one found when the TV opened
ipcMain.handle('update:find', async () => (update = await updater.findUpdate(app.getVersion())));
ipcMain.handle('update:download', () => updater.downloadUpdate(update, (part) => send('update:progress', part)));
// The installer replaces the TV's files, so the TV closes, and turns Android off first, as always
ipcMain.handle('update:install', async () => {
  closing = true;
  stopCast();
  closeAndroid();
  try {
    await stopAndroid();
    await updater.installUpdate(update);
  } catch (error) {
    closing = false;
    androidStarting = null; // if it was starting, that attempt was left waiting for the TV to close
    startAndroid().catch(() => {}); // whoever opens an app is told why
    throw error;
  }
  app.quit();
});

let closing = false;
app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 1280, height: 720, minWidth: 960, minHeight: 540, show: false, backgroundColor: '#14212e',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: false, // the preload reads the picture straight from the emulator's memory (screen.js)
      backgroundThrottling: false, // when casting, the picture has to keep going even if the TV is minimized
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  win.removeMenu(); // Electron's own, out of sight: its F11 undid ours, Ctrl+R reloaded the TV, and Ctrl+W turned it off
  // fullscreen in the constructor does not always cover the taskbar on Windows
  win.once('ready-to-show', () => { win.setFullScreen(true); win.show(); });
  // minimized, nobody sees the picture (screen.js). Coming back to full screen fires "enter-full-screen", and not "restore"
  for (const ev of ['minimize', 'restore', 'enter-full-screen']) win.on(ev, () => send('minimized', win.isMinimized()));
  win.webContents.on('before-input-event', (_ev, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') win.setFullScreen(!win.isFullScreen());
  });
  // the button says "Full screen" or "Exit full screen" according to the actual state
  for (const ev of ['enter-full-screen', 'leave-full-screen']) win.on(ev, () => send('fullscreen', win.isFullScreen()));
  // closing the TV, with ⏻ or with the X, turns Android off too: hidden, it would keep taking up several GB of memory
  win.on('close', (ev) => {
    if (closing) return;
    ev.preventDefault();
    closing = true;
    stopCast();
    closeAndroid();
    win.hide();
    stopAndroid().finally(() => app.quit());
  });
  win.loadFile('index.html');
  try { watchDownloads(); } catch {} // this PC has no Downloads folder: it may have been on a drive that's gone
  interceptDownloads();
  if (fs.existsSync(tunnel.EXE)) tunnel.closeOrphans(); // a link left over from a party, if the TV closed abruptly
});
app.on('second-instance', () => { if (win && !closing) { win.restore(); focusTv(); } });
app.on('window-all-closed', () => app.quit());
