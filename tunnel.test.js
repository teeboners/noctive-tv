const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { openTunnel } = require('./tunnel');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A fake cloudflared that prints what the real one does (on stderr, in chunks) and then runs `then`.
function fake(chunks, then = 'setInterval(() => {}, 1000)') {
  const script = `const c = ${JSON.stringify(chunks)}; let i = 0;
    const next = () => { if (i < c.length) { process.stderr.write(c[i++]); setTimeout(next, 20); } else { ${then} } }; next();`;
  return () => spawn(process.execPath, ['-e', script]);
}
const BANNER = [
  '2026-12-17T20:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...\n',
  '2026-12-17T20:00:01Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |\n',
  '2026-12-17T20:00:01Z INF |  https://lazy-tig', 'er-example-words.trycloudflare.com                                       |\n',
  '2026-12-17T20:00:02Z INF Registered tunnel connection connIndex=0 connection=0a1b event=0 ip=198.41.192.7 location=lax01 protocol=quic\n',
];

test('hands over the link once it takes visitors and its name exists, even if lines arrive split; closing it is not reported as a drop', async () => {
  const ends = [], asked = [];
  let exists;
  const opening = openTunnel(8099, (why) => ends.push(why), fake(BANNER), (url) => { asked.push(url); return new Promise((resolve) => { exists = () => resolve(true); }); });
  while (!asked.length) await wait(5);
  assert.equal(await Promise.race([opening, wait(50)]), undefined); // whoever opened it now would get an error
  exists();
  const link = await opening;
  assert.equal(link.url, 'https://lazy-tiger-example-words.trycloudflare.com');
  assert.deepEqual(asked, [link.url]);
  link.close();
  await wait(200);
  assert.deepEqual(ends, []);
});

test('if cloudflared quits before opening, it explains the last error it printed', async () => {
  const failed = fake([BANNER[0], '2026-12-17T20:00:01Z ERR Error unmarshaling QuickTunnel response: status_code="429 Too Many Requests"\n'], 'process.exit(1)');
  await assert.rejects(openTunnel(8099, () => {}, failed), /^Error: Couldn’t create the public link: Error unmarshaling QuickTunnel response: status_code="429 Too Many Requests"$/);
});

test('if the link drops, it says so: after opening, or while its name does not exist yet', async () => {
  const drops = fake([...BANNER, '2026-12-17T20:00:09Z ERR failed to serve tunnel connection error="no internet"\n'], 'process.exit(1)');
  let ended;
  const gone = new Promise((resolve) => { ended = resolve; });
  await openTunnel(8099, ended, drops, async () => true);
  assert.match(await gone, /failed to serve tunnel connection/);
  await assert.rejects(openTunnel(8099, () => assert.fail('it never opened'), drops, () => new Promise(() => {})), /Couldn’t create the public link: failed to serve/);
});

test('if the name takes too long to exist, it asks for another link, and never hands over one that does not work', async () => {
  const procs = [], start = () => { procs.push(fake(BANNER)()); return procs.at(-1); }, never = () => assert.fail('it was not a drop');
  (await openTunnel(8099, never, start, async () => procs.length === 2)).close();
  assert.equal(procs.length, 2);
  await assert.rejects(openTunnel(8099, never, start, async () => false), /^Error: Couldn’t create the public link: Cloudflare took too long to respond\.$/);
  assert.equal(procs.length, 5);
  assert.ok(procs.every((proc) => proc.killed));
});
