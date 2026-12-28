const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'noctive-tv-'));
process.env.LOCALAPPDATA = process.env.USERPROFILE = tmp; // the install tests stay away from the real Android
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { LANGUAGES } = require('./i18n');
const { TAR, PARTS, fromCatalog, install, hardwareOptions, recommended, validHardware, setIni, emulatorArgs, emulatorEnv, parseRunning } = require('./components');

const PC = (gb, threads) => ({ ram: gb * 1024, threads });

test('the recommended settings leave the PC most of its memory and processor', () => {
  assert.deepEqual(recommended(PC(64, 24)), { ram: 4096, cores: 4, gpu: 'host', height: 1080 });
  assert.deepEqual(recommended(PC(16, 8)), { ram: 4096, cores: 4, gpu: 'host', height: 1080 });
  assert.deepEqual(recommended(PC(4, 2)), { ram: 2048, cores: 2, gpu: 'host', height: 1080 });
  for (const pc of [PC(4, 2), PC(8, 4), PC(16, 8), PC(32, 16), PC(64, 24)]) {
    const options = hardwareOptions(pc), best = recommended(pc);
    for (const key of Object.keys(best)) assert.ok(options[key].includes(best[key]), `${key} ${best[key]}`);
    assert.ok(Math.max(...options.cores) <= 6);
  }
});

test('saved settings are respected, and invalid ones go back to the recommended values', () => {
  const pc = PC(16, 8);
  assert.deepEqual(validHardware({ ram: 6144, cores: 2, gpu: 'swiftshader', height: 720 }, pc), { ram: 6144, cores: 2, gpu: 'swiftshader', height: 720 });
  // from a bigger PC, or damaged
  assert.deepEqual(validHardware({ ram: 16384, cores: 64, gpu: '-evil', height: '720' }, pc), recommended(pc));
  assert.deepEqual(validHardware(null, pc), recommended(pc));
});

test('changes the virtual TV settings without touching the rest', () => {
  const before = 'hw.lcd.width=1920\r\nhwxlcd.width=1\r\nhw.ramSize = 2\r\nimage.sysdir.1=a\\b\\\r\n';
  const after = setIni(before, { 'hw.lcd.width': 1280, 'hw.ramSize': '$&', 'hw.new': 'yes' });
  assert.equal(after, 'hw.lcd.width=1280\r\nhwxlcd.width=1\r\nhw.ramSize=$&\r\nimage.sysdir.1=a\\b\\\nhw.new=yes\n');
});

test('Android always starts cold, with the picture protected by a key', () => {
  const hw = recommended(PC(16, 8)), args = emulatorArgs(hw);
  for (const flag of ['-no-snapshot', '-no-window', '-grpc-use-token']) assert.ok(args.includes(flag), flag);
  assert.deepEqual(['-memory', '-cores', '-gpu'].map((flag) => args[args.indexOf(flag) + 1]), ['4096', '4', 'host']);
  assert.ok(args.every((a) => typeof a === 'string'));
  assert.equal(emulatorEnv(hw).ANDROID_EMU_MEDIA_DECODER_CUDA, '1');
  assert.equal(emulatorEnv({ ...hw, gpu: 'swiftshader' }).ANDROID_EMU_MEDIA_DECODER_CUDA, process.env.ANDROID_EMU_MEDIA_DECODER_CUDA);
});

test('recognizes only the TV’s emulator among the ones running', () => {
  const text = (name) => `avd.id=${name}\r\navd.name=${name}\r\ngrpc.token=abc/+9=\r\ngrpc.port=8580\r\n`;
  assert.deepEqual(parseRunning(text('NoctiveTV')), { port: 8580, token: 'abc/+9=' });
  assert.equal(parseRunning(text('Medium_Phone')), null);
  assert.equal(parseRunning(''), null);
});

// ---- Installing Android: with fake packages and without going online ----

const OWN = path.join(tmp, 'NoctiveTV', 'android');
const installed = () => fs.readFileSync(path.join(OWN, 'platform-tools', 'adb.exe'), 'utf8');
// leaves in `folder` a package shaped like Google's and returns its entry
function fakePart(folder, file, content) {
  const src = path.join(tmp, 'build', 'platform-tools'), zip = path.join(folder, file);
  for (const dir of [src, folder]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(src, 'adb.exe'), content);
  execFileSync(TAR, ['-a', '-cf', zip, '-C', path.dirname(src), 'platform-tools']);
  const data = fs.readFileSync(zip), hash = (algorithm) => crypto.createHash(algorithm).update(data).digest('hex');
  return { zip, data, sha1: hash('sha1'), part: { ...PARTS[0], url: new URL(file, PARTS[0].url).href, size: data.length, sha256: hash('sha256') } };
}
// Fake Google: serves those files, partial requests included, and 404 for everything else
function fakeGoogle(t, files) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, { headers } = {}) => {
    const data = files[path.basename(String(url))], from = Number(headers?.Range.match(/\d+/)[0] ?? 0);
    asked.push(`${path.basename(String(url))}${from ? ` from ${from}` : ''}`);
    return data ? new Response(data.slice(from), { status: from ? 206 : 200 }) : new Response('', { status: 404 });
  });
  return asked;
}

test('Google’s files next to the installer are used without internet and stay where they were', async (t) => {
  const folder = path.join(tmp, 'Zoë’s USB drive'), { zip, part } = fakePart(folder, 'tools.zip', 'from the USB drive');
  fs.mkdirSync(path.dirname(OWN), { recursive: true });
  fs.writeFileSync(path.join(OWN, '..', 'license-accepted.txt'), folder, 'utf16le'); // like FileWriteUTF16LE in the installer
  const asked = fakeGoogle(t, {});
  await install(() => {}, [part]);
  assert.equal(installed(), 'from the USB drive');
  assert.deepEqual(asked, []);
  assert.ok(fs.existsSync(zip));
});

test('if the file next to the installer is damaged, it is downloaded from Google', async (t) => {
  const folder = path.join(tmp, 'Zoë’s USB drive'), { part, data } = fakePart(path.join(tmp, 'google'), 'tools.zip', 'from Google');
  fs.writeFileSync(path.join(folder, 'tools.zip'), 'half of it');
  const asked = fakeGoogle(t, { 'tools.zip': data });
  await install(() => {}, [part]);
  assert.equal(installed(), 'from Google');
  assert.deepEqual(asked, ['tools.zip']);
  assert.equal(fs.readFileSync(path.join(folder, 'tools.zip'), 'utf8'), 'half of it');
});

test('a download that gets cut off says so plainly and then resumes where it left off', async (t) => {
  const { part, data } = fakePart(path.join(tmp, 'google'), 'cut.zip', 'whole');
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({ pull: (c) => c.error(new TypeError('terminated')) })), { times: 1 });
  await assert.rejects(install(() => {}, [part]), /Lost the connection/);
  await new Promise((r) => setTimeout(r, 100)); // the file the failed download managed to open closes a bit later
  fs.writeFileSync(path.join(OWN, 'cut.zip'), data.subarray(0, 100));
  const asked = fakeGoogle(t, { 'cut.zip': data }), seen = [];
  await install(({ step, done }) => seen.push(`${step} ${done}`), [part]);
  assert.equal(installed(), 'whole');
  assert.deepEqual(asked, ['cut.zip from 100']);
  assert.deepEqual(seen, [`downloading ${data.length}`, `unpacking ${data.length}`]);
  assert.ok(!fs.existsSync(path.join(OWN, 'cut.zip')));
});

const CATALOG = (file, { data, sha1 }) => `<remotePackage path="platform-tools"><uses-license ref="android-sdk-preview-license"/><channelRef ref="channel-2"/>
    <archives><archive><complete><size>9</size><checksum type="sha1">be7a</checksum><url>beta-win.zip</url></complete><host-os>windows</host-os></archive></archives></remotePackage>
  <remotePackage path="platform-tools"><channelRef ref="channel-0"/><archives>
    <archive><complete><size>8</size><checksum type="sha1">11</checksum><url>tools-linux.zip</url></complete><host-os>linux</host-os></archive>
    <archive><complete><size>7</size><checksum type="sha1">22</checksum><url>tools-win-arm.zip</url></complete><host-os>windows</host-os><host-arch>aarch64</host-arch></archive>
    <archive><complete><size>${data.length}</size><checksum type="sha1">${sha1}</checksum><url>${file}</url></complete><host-os>windows</host-os></archive>
  </archives></remotePackage>`;

test('if Google pulls a version, the current stable one from its catalog is downloaded', async (t) => {
  const old = fakePart(path.join(tmp, 'google'), 'retired.zip', 'old').part, now = fakePart(path.join(tmp, 'google'), 'current.zip', 'current');
  const asked = fakeGoogle(t, { 'current.zip': now.data, 'repository2-3.xml': Buffer.from(CATALOG('current.zip', now)) });
  await install(() => {}, [old]);
  assert.equal(installed(), 'current');
  assert.deepEqual(asked, ['retired.zip', 'repository2-3.xml', 'current.zip']);
  assert.throws(() => fromCatalog('<html>', old), /no longer offers/);
});

test('the README and the installer show the same direct links that get downloaded', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8'), readme = read('README.md');
  for (const { url, sha256 } of PARTS) {
    assert.ok(readme.includes(url) && readme.includes(sha256), `README: ${url}`);
    for (const code of Object.keys(LANGUAGES)) assert.ok(read(`build/license_${code.replace('-', '_')}.txt`).includes(url), `license in ${code}: ${url}`);
  }
});
