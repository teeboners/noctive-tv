const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build, version } = require('./package.json');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'noctive-tv-'));
process.env.LOCALAPPDATA = tmp;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { REPO, FILE, findUpdate, downloadUpdate, installUpdate } = require('./updater');

const program = Buffer.from('not really a program '.repeat(9000)), sha256 = crypto.createHash('sha256').update(program).digest('hex');
const release = (tag_name, asset) => ({ tag_name, assets: [{ name: 'notes.txt' }, { name: FILE, size: program.length, digest: `sha256:${sha256}`, ...asset }] });
const answers = (t, answer) => t.mock.method(globalThis, 'fetch', async () => (answer instanceof Error ? Promise.reject(answer) : new Response(answer)));
const saved = () => fs.readdirSync(path.join(tmp, 'NoctiveTV', 'update'), { recursive: true });

test('looks for the installer that npm run dist builds, under a tag like this version’s', () => {
  assert.equal(FILE, build.artifactName.replace('${ext}', 'exe'));
  assert.match(version, /^\d+\.\d+\.\d+$/);
});

test('offers the latest release only if it is newer', async (t) => {
  const fetch = answers(t, '');
  for (const [tag, current, newer] of [['v1.0.1', '1.0.0', true], ['v1.10.0', '1.9.3', true], ['v2.0.0', '1.99.99', true], ['v1.0.0', '1.0.0', false], ['v1.9.3', '1.10.0', false]]) {
    fetch.mock.mockImplementation(async () => Response.json(release(tag)));
    assert.deepEqual(await findUpdate(current), newer ? { version: tag.slice(1), size: program.length, sha256 } : null, `${tag} on ${current}`);
  }
  assert.equal(fetch.mock.calls[0].arguments[0], `https://api.github.com/repos/${REPO}/releases/latest`);
});

test('without internet, or with a release it cannot trust, it says it could not find out', async (t) => {
  for (const answer of [new TypeError('fetch failed'), '<html>Sign in to this Wi-Fi</html>', '{"message":"Not Found"}', JSON.stringify({ tag_name: 'v9.0.0', assets: [] }),
    JSON.stringify(release('v9.0.0', { digest: null })), JSON.stringify(release('v9.0.0', { digest: 'md5:00' })), JSON.stringify(release('v9.0.0/../../evil')), JSON.stringify(release('nightly'))]) {
    t.mock.restoreAll();
    answers(t, answer);
    await assert.rejects(findUpdate('1.0.0'), undefined, String(answer));
  }
});

test('downloads the installer, and only keeps it if it arrived whole', async (t) => {
  const update = { version: '1.0.1', size: program.length, sha256 }, progress = [];
  const attempt = (answer) => { t.mock.restoreAll(); return [answers(t, answer), downloadUpdate(update, (part) => progress.push(part))]; };

  await assert.rejects(attempt(new TypeError('fetch failed'))[1], /^Error: Couldn’t download the new version/);
  await assert.rejects(attempt(program.subarray(9))[1], /^Error: The new version arrived damaged/);
  assert.deepEqual(saved(), [sha256]);
  await assert.rejects(attempt(new ReadableStream({ pull(c) { if (progress.length > 3) c.error(new TypeError('terminated')); else c.enqueue(program.subarray(0, 100)); } }))[1], /^Error: The download of the new version got cut off/);

  progress.length = 0;
  const [fetch, done] = attempt(program);
  await done;
  assert.equal(fetch.mock.calls[0].arguments[0], `https://github.com/${REPO}/releases/download/v1.0.1/${FILE}`);
  assert.deepEqual(saved(), [sha256, path.join(sha256, FILE)]);
  assert.equal(progress.at(-1), 1);
  await attempt(new Error('it is already here'))[1];
  await assert.rejects(downloadUpdate({ ...update, sha256: 'f'.repeat(64) }, () => {}), /Couldn’t download/); // the same version, published again
});

test('if Windows refuses to run the installer, it tries again, and in the end says where to get it', async () => {
  await assert.rejects(installUpdate({ sha256 }, 1), new RegExp(`^Error: Windows didn’t let the new version install.*github.com/${REPO}/releases/latest$`)); // the file above is not a program
  await assert.rejects(installUpdate({ sha256: 'f'.repeat(64) }, 1), /Windows didn’t let/); // the antivirus took it away
  const installing = installUpdate({ sha256 }, 50);
  fs.copyFileSync(path.join(process.env.SystemRoot, 'System32', 'hostname.exe'), path.join(tmp, 'NoctiveTV', 'update', sha256, FILE)); // now it is one
  await installing;
});

test('once up to date, the installer it came from is deleted', async (t) => {
  answers(t, JSON.stringify(release('v1.0.1')));
  assert.equal(await findUpdate('1.0.1'), null);
  assert.ok(!fs.existsSync(path.join(tmp, 'NoctiveTV', 'update')));
});
