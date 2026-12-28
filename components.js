// What the TV needs from Android: finds it on the PC or downloads it from Google, and sets up the virtual TV with the chosen
// hardware.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');
const { t, en } = require('./i18n');

const run = promisify(execFile);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- Components ----

// Google's direct links to the exact versions this was tested with. Their license does not allow shipping them inside the
// installer: each PC downloads them during setup, after the person accepts that license.
const GOOGLE = 'https://dl.google.com/android/repository/';
const PARTS = [
  { name: en('Android tools'), dir: 'platform-tools', check: 'adb.exe', url: `${GOOGLE}platform-tools_r37.0.1-win.zip`,
    size: 8044989, sha256: '45f4d63113e895ebde0c90f194099a4676b6ac653bd28d54314a9e022bbc1a99' },
  { name: en('Android Emulator'), dir: 'emulator', check: 'emulator.exe', url: `${GOOGLE}emulator-windows_x64-16428233.zip`,
    size: 455342868, sha256: '3b524b6e0f1f5506d3d81af62ec9ce15b2a6f80f467e99574e167514ca181401' },
  // 64-bit with 4 KB pages: the 16 KB image does not load the native libraries of older apps
  { name: 'Android TV 16', dir: 'system-images/android-36/android-tv/x86_64', check: 'system.img', url: `${GOOGLE}sys-img/android-tv/x86_64-36_r04.zip`,
    size: 990109855, sha256: '4572051a587a35ceb5c72f8bc6b008ef80141a7b4dfbbf4907c886f8b507e097' },
];
const DISK_NEEDED = 16e9; // the download, unpacked, plus room for apps

const OWN_SDK = path.join(process.env.LOCALAPPDATA, 'NoctiveTV', 'android');
const has = (sdk, part) => fs.existsSync(path.join(sdk, part.dir, part.check));
// its own first; if the PC already has the full Android SDK, that one is used and nothing is downloaded
const SDK = [OWN_SDK, path.join(process.env.LOCALAPPDATA, 'MiSmartTV', 'android'), process.env.ANDROID_HOME, path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk')]
  .find((dir) => dir && PARTS.every((part) => has(dir, part))) ?? OWN_SDK;
const ADB = path.join(SDK, 'platform-tools', 'adb.exe');
const EMULATOR = path.join(SDK, 'emulator', 'emulator.exe');
const TAR = path.join(process.env.SystemRoot, 'System32', 'tar.exe'); // Windows' own tar opens zips; the one in Git does not

const missingParts = () => PARTS.filter((part) => !has(SDK, part));

// Exists once the person has accepted Google's license. The installer writes in it which folder it was in, because Google's files
// may come right next to it; if the license was accepted on the TV, it is empty.
const ACCEPTED = path.join(OWN_SDK, '..', 'license-accepted.txt');
const licenseAccepted = () => fs.existsSync(ACCEPTED);

async function hashOf(file, algorithm) {
  const hash = crypto.createHash(algorithm);
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

// Google's file that came next to the installer, or null. With it, there is no need for the internet.
async function besideInstaller({ url, sha256 }) {
  const folder = fs.readFileSync(ACCEPTED, 'utf16le'), zip = path.join(folder, path.basename(url));
  return folder && fs.existsSync(zip) && await hashOf(zip, 'sha256') === sha256 ? zip : null;
}

const noInternet = () => { throw new Error(t('Lost the connection to Google’s servers. Check your internet connection and try again: it picks up where it left off.')); };

// Google keeps almost all of its old versions, but makes no promises. If it pulls one of these, the current one in its catalog is
// used, the same catalog Android Studio checks.
async function currentVersion(part) {
  const res = await fetch(new URL(part.dir.startsWith('system-images') ? 'sys-img2-3.xml' : 'repository2-3.xml', part.url)).catch(noInternet);
  return fromCatalog(await res.text(), part);
}
function fromCatalog(xml, part) {
  const id = `path="${part.dir.replaceAll('/', ';')}"`;
  const stable = xml.split('<remotePackage ').find((p) => p.startsWith(id) && p.includes('ref="channel-0"'));
  const archive = stable?.split('<archive>').slice(1).find((a) => !/<host-os>(?!windows)|aarch64/.test(a));
  const [, size, sha1, file] = archive?.match(/<size>(\d+)<.*?"sha1">(\w+)<.*?<url>([\w.-]+)</s) ?? [];
  if (!file) throw new Error(t('Google no longer offers {name}.', { name: t(part.name) }));
  return { ...part, url: new URL(file, part.url).href, size: Number(size), sha1, sha256: undefined };
}

// Returns the file, already verified. A download that got cut off resumes where it left off. onBytes gets the bytes so far.
async function download(part, onBytes) {
  const { name, url, size } = part, zip = path.join(OWN_SDK, path.basename(url));
  let got = fs.existsSync(zip) ? fs.statSync(zip).size : 0;
  if (got < size) {
    const res = await fetch(url, got ? { headers: { Range: `bytes=${got}-` } } : {}).catch(noInternet);
    if (res.status === 404 && part.sha256) {
      fs.rmSync(zip, { force: true });
      return download(await currentVersion(part), onBytes);
    }
    if (!res.ok) throw new Error(t('Couldn’t download {name}: Google’s server responded with error {status}.', { name: t(name), status: res.status }));
    if (res.status !== 206) got = 0; // it sent the whole file
    await pipeline(Readable.fromWeb(res.body), async function* (chunks) {
      for await (const chunk of chunks) { got += chunk.length; onBytes(got); yield chunk; }
    }, fs.createWriteStream(zip, { flags: res.status === 206 ? 'a' : 'w' })).catch((error) => {
      if (error instanceof TypeError) noInternet(); // this is how fetch says it got cut off; disk errors go through as they are
      throw error;
    });
  }
  const algorithm = part.sha256 ? 'sha256' : 'sha1'; // the catalog only publishes SHA-1
  if (await hashOf(zip, algorithm) === part[algorithm]) return zip;
  fs.rmSync(zip);
  throw new Error(t('{name} arrived damaged. Try again.', { name: t(name) }));
}

// Unpacked off to the side and moved at the end: if the power goes out halfway, no incomplete component is left looking finished.
async function extract(zip, { dir }) {
  const tmp = path.join(OWN_SDK, 'unpacking'), target = path.join(OWN_SDK, dir);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  await run(TAR, ['-xf', zip, '-C', tmp], { windowsHide: true });
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  for (let i = 0; ; i++) { // antivirus software may be holding the new files
    try { fs.renameSync(path.join(tmp, path.basename(dir)), target); break; } catch (error) { if (i === 20) throw error; await sleep(500); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}

// onProgress gets { name, step: 'downloading' | 'unpacking', done, total }, in bytes of the whole download
async function install(onProgress, parts = missingParts()) {
  fs.mkdirSync(path.join(OWN_SDK, 'platforms'), { recursive: true }); // the emulator insists on this folder, even if empty
  if (!licenseAccepted()) fs.writeFileSync(ACCEPTED, '');
  const { bavail, bsize } = fs.statfsSync(OWN_SDK);
  if (bavail * bsize < DISK_NEEDED) throw new Error(t('You need {needed} GB of free disk space, and there are {free} GB left.', { needed: DISK_NEEDED / 1e9, free: Math.floor(bavail * bsize / 1e9) }));
  const total = parts.reduce((sum, p) => sum + p.size, 0);
  let before = 0;
  for (const part of parts) {
    const beside = await besideInstaller(part);
    const zip = beside ?? await download(part, (got) => onProgress({ name: part.name, step: 'downloading', done: before + got, total }));
    before += part.size;
    onProgress({ name: part.name, step: 'unpacking', done: before, total });
    await extract(zip, part);
    if (!beside) fs.rmSync(zip); // the one that came with the installer is left alone
  }
}

// ---- Hardware ----

const CORES = [2, 4, 6]; // this emulator uses 6 at most, even if asked for more
const RAM = [2048, 3072, 4096, 6144, 8192, 12288, 16384];
const thisPc = () => ({ ram: Math.round(os.totalmem() / 2 ** 30) * 1024, threads: os.cpus().length });

// gpu: "host" uses the PC's graphics card, and "swiftshader" draws with the processor. height: screen lines.
const hardwareOptions = ({ ram, threads }) => ({
  ram: RAM.filter((m) => m <= Math.max(RAM[0], ram / 2)), cores: CORES.filter((c) => c <= Math.max(CORES[0], threads)),
  gpu: ['host', 'swiftshader'], height: [1080, 720],
});
// Movies, 60 FPS video, and opening apps went just as fast with 4 GB and 2 cores as with 8 and 6 on a 24-thread PC. 4 cores leave room on
// slower ones, and the bigger options are for keeping many apps open.
const recommended = ({ ram, threads }) => ({
  ram: RAM.findLast((m) => m <= Math.min(4096, ram / 4)) ?? RAM[0], cores: CORES.findLast((c) => c <= Math.min(4, threads / 2)) ?? CORES[0],
  gpu: 'host', height: 1080,
});
// what was saved may come from another PC or be damaged: anything not among the options goes back to the recommended value
function validHardware(saved, pc) {
  const options = hardwareOptions(pc);
  return Object.fromEntries(Object.entries(recommended(pc)).map(([key, value]) => [key, options[key].includes(saved?.[key]) ? saved[key] : value]));
}

// ---- Virtual TV ----

const PORT = 5580; // fixed port, to stay clear of other emulators
const SERIAL = `emulator-${PORT}`;
const AVD_HOME = path.join(os.homedir(), '.android', 'avd');
// Noctive TV used to be called Mi Smart TV. On a PC that already has that one, it keeps using its Android, with the apps and
// sign-ins it has.
const FORMER = fs.existsSync(path.join(AVD_HOME, 'MiSmartTV.ini'));
const AVD = FORMER ? 'MiSmartTV' : 'NoctiveTV', AVD_DIR = path.join(AVD_HOME, `${AVD}.avd`);
const NEW_AVD = `avd.ini.encoding=UTF-8
abi.type=x86_64
hw.cpu.arch=x86_64
image.sysdir.1=system-images\\android-36\\android-tv\\x86_64\\
tag.id=android-tv
tag.display=Android TV
target=android-36
disk.dataPartition.size=16G
hw.audioInput=yes
hw.audioOutput=yes
hw.battery=no
hw.dPad=yes
hw.gps=no
hw.gpu.enabled=yes
hw.mainKeys=yes
hw.sdCard=no
hw.sensors.orientation=no
hw.sensors.proximity=no
`;

function setIni(text, values) {
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${value}`, old = new RegExp(`^${key.replaceAll('.', '\\.')} ?=.*$`, 'm');
    text = old.test(text) ? text.replace(old, () => line) : `${text.trimEnd()}\n${line}\n`;
  }
  return text;
}

// Creates the virtual TV if there is none and applies the chosen settings; an existing one keeps its apps and data.
function prepareAvd({ height }) {
  const ini = path.join(AVD_HOME, `${AVD}.ini`), cfg = path.join(AVD_DIR, 'config.ini');
  fs.mkdirSync(AVD_DIR, { recursive: true });
  if (!fs.existsSync(ini)) fs.writeFileSync(ini, `avd.ini.encoding=UTF-8\npath=${AVD_DIR}\npath.rel=avd\\${AVD}.avd\ntarget=android-36\n`);
  const text = fs.existsSync(cfg) ? fs.readFileSync(cfg, 'utf8') : NEW_AVD;
  const fixed = setIni(text, {
    // the TV profile comes with no touch or keyboard, and the mouse would not click
    'hw.screen': 'multi-touch', 'hw.keyboard': 'yes', 'vm.heapSize': '512M',
    'hw.lcd.width': height * 16 / 9, 'hw.lcd.height': height, 'hw.lcd.density': height === 720 ? 213 : 320,
  });
  if (fixed !== text) fs.writeFileSync(cfg, fixed);
}
const firstBoot = () => !fs.existsSync(path.join(AVD_DIR, 'userdata-qemu.img.qcow2'));

const emulatorArgs = ({ ram, cores, gpu }) => ['-avd', AVD, '-port', PORT, '-no-boot-anim', '-no-window', '-no-metrics',
  // It never saves or loads a startup snapshot: turning off the PC with the TV on left it damaged or with Android hung, and every
  // start loaded it again ("it just keeps loading and my apps don't show up"). A cold start takes about 15 s.
  '-no-snapshot',
  '-memory', ram, '-cores', cores, '-gpu', gpu,
  // the picture comes out here (screen.js): with a key and only inside this PC; without the key it would be open to the whole network
  '-grpc', PORT + 3000, '-grpc-use-token'].map(String);
const emulatorEnv = ({ gpu }) => ({ ...process.env, ANDROID_HOME: SDK, ANDROID_SDK_ROOT: SDK, ANDROID_AVD_HOME: AVD_HOME,
  // decodes video on an NVIDIA card; with any other brand the emulator just uses the processor
  ...(gpu === 'host' && { ANDROID_EMU_MEDIA_DECODER_CUDA: '1', ANDROID_EMU_MEDIA_DECODER_CUDA_HEVC: '1', ANDROID_EMU_MEDIA_DECODER_CUDA_VPX: '1' }) });

// Every running emulator publishes a file with its details. Returns { port, token } for our picture, or null.
const RUNNING = path.join(process.env.LOCALAPPDATA, 'Temp', 'avd', 'running');
function parseRunning(text) {
  const value = (key) => text.match(new RegExp(`^${key} ?= ?(.*?)\\r?$`, 'm'))?.[1];
  if (value('avd\\.name') !== AVD) return null;
  return { port: Number(value('grpc\\.port')), token: value('grpc\\.token') };
}
function runningEmulator() {
  try {
    return fs.readdirSync(RUNNING).map((f) => parseRunning(fs.readFileSync(path.join(RUNNING, f), 'utf8'))).find(Boolean) ?? null;
  } catch { return null; } // without that folder, none was ever opened
}

// Why Windows virtualization cannot be used, according to the emulator itself: null, 'bios', or 'off'.
async function virtualizationProblem() {
  const code = await run(path.join(SDK, 'emulator', 'emulator-check.exe'), ['accel'], { windowsHide: true }).then(() => 0, (e) => e.code);
  return code === 0 ? null : code === 9 ? 'bios' : 'off';
}

module.exports = {
  SDK, ADB, EMULATOR, TAR, PORT, SERIAL, FORMER, PARTS, missingParts, licenseAccepted, fromCatalog, install, thisPc, hardwareOptions,
  recommended, validHardware, setIni, prepareAvd, firstBoot, emulatorArgs, emulatorEnv, parseRunning, runningEmulator, virtualizationProblem,
};
