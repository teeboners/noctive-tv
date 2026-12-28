const test = require('node:test');
const assert = require('node:assert/strict');
const { castMessage, castReader, fixHeader, serveTv } = require('./cast');
const { parse } = require('./proto');

test('Google Cast messages: round trip, even if they arrive split or stuck together', () => {
  const got = [];
  const read = castReader((from, data) => got.push([from, data]));
  const bytes = Buffer.concat([castMessage('receiver-0', 'receiver', { type: 'LAUNCH', appId: 'CC1AD845' }), castMessage('app-1', 'media', { title: 'é' })]);
  read(bytes.subarray(0, 7));
  read(bytes.subarray(7));
  assert.deepEqual(got, [['noctive-tv', { type: 'LAUNCH', appId: 'CC1AD845' }], ['noctive-tv', { title: 'é' }]]);
  const first = parse(bytes.subarray(4, 4 + bytes.readUInt32BE(0)));
  assert.deepEqual([first[1], String(first[3]), String(first[4]), first[5]], [0, 'receiver-0', 'urn:x-cast:com.google.cast.receiver', 0]);
});

// real header from the Electron 44 recorder: Segment, Info, Tracks (H.264 video and Opus audio), and the first Cluster
const HEADER = Buffer.from('1853806701ffffffffffffff1549a966992ad7b1830f42404d80864368726f6d655741864368726f6d65'
  + '1654ae6b407faebed7810173c5877abfeed67385e0838101868f565f4d504547342f49534f2f415643e09bb0820780ba82043855b09055b1810155b9810155ba810155bb8101'
  + 'aebdd7810273c587406c1840192a6983810286' + '86415f4f50555363a2934f707573486561640102000080bb0000000000e18db584473b80009f8102626481201f43b67501ffffffffffffff', 'hex');

test('the live video header declares the frame rate and the sound delay, each on its own track', () => {
  const fixed = fixHeader(HEADER);
  // reads the tracks back: { type: contains… }
  const size = (b, at) => { const n = Math.clz32(b[at]) - 23; return [at + n, b.readUIntBE(at, n) - 2 ** (7 * n)]; };
  const [start, length] = size(fixed, fixed.indexOf('1654ae6b', 'hex') + 4);
  const tracks = [];
  for (let at = start; at < start + length;) { const [body, n] = size(fixed, at + 1); tracks.push(fixed.subarray(body, body + n)); at = body + n; }
  const [video, audio] = tracks;
  assert.equal(tracks.length, 2);
  assert.ok(video.includes('838101', 'hex') && video.includes('23e383', 'hex') && !video.includes('56aa', 'hex'));
  assert.ok(audio.includes('838102', 'hex') && audio.includes('56aa84', 'hex') && !audio.includes('23e383', 'hex'));
  assert.equal(fixed.subarray(start + length, start + length + 4).toString('hex'), '1f43b675'); // the video follows, untouched
  assert.deepEqual(fixHeader(Buffer.from('something else')), Buffer.from('something else'));
});

test('the link controls the TV: only with the code, in JSON, and reporting what goes wrong', async () => {
  const got = [], notes = [];
  const tv = await serveTv({ onViewer() {}, onLeave() {}, remote: {
    input: (events) => got.push(events), apps: async () => ({ apps: [{ pkg: 'a.b' }], open: false }),
    async open(pkg) { if (pkg !== 'a.b') throw new Error('Invalid package'); got.push(pkg); },
    health: (browser, health) => notes.push([browser, health]),
  } });
  const post = (path, body, type = 'application/json') => fetch(`http://127.0.0.1${path}`, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) });
  const key = [{ t: 'key', code: 4 }];
  try {
    assert.equal((await post(`${tv.path}/input`, key)).status, 204);
    assert.equal((await post(`${tv.path}/open`, { pkg: 'a.b' })).status, 204);
    assert.deepEqual(got, [key, 'a.b']);
    assert.deepEqual(await (await fetch(`http://127.0.0.1${tv.path}/apps`)).json(), { apps: [{ pkg: 'a.b' }], open: false });
    const failed = await post(`${tv.path}/open`, { pkg: 'x' });
    assert.deepEqual([failed.status, await failed.json()], [400, { error: 'Invalid package' }]);
    assert.equal((await post(`${tv.path}/health`, { stalls: 1 })).status, 204);
    assert.deepEqual(notes.map(([browser, health]) => [typeof browser, health]), [['string', { stalls: 1 }]]);
    assert.equal((await post(`${tv.path}/input`, { t: 'key' })).status, 400); // it goes in a list
    assert.equal((await post(`${tv.path}/input`, key, 'text/plain')).status, 400); // what another page could send without permission
    for (const path of [tv.path.replace(/\w+$/, 'other2/input'), `${tv.path}x/input`, `${tv.path}/other`]) assert.equal((await post(path, key)).status, 404, path);
    assert.equal(got.length, 2);
  } finally {
    tv.close();
    await new Promise((r) => setTimeout(r, 100)); // the next test uses the same port: give fetch time to let go of this connection
  }
});

test('the video is only served with the link’s code, and it reports who comes and who goes', async () => {
  const events = [];
  const tv = await serveTv({ onViewer: (id) => events.push(`${id} joins`), onLeave: (id, left) => events.push(`${id} leaves, ${left} left`) });
  const base = `http://127.0.0.1${tv.path.match(/^:\d+/)[0]}`;
  try {
    for (const url of ['/', '//', '/tv', '/other/tv', `${tv.path.replace(/^:\d+/, '')}/other`]) assert.equal((await fetch(base + url)).status, 404, url);
    assert.match(await (await fetch(`http://127.0.0.1${tv.path}`)).text(), /Watch Noctive TV/);
    assert.deepEqual(events, []);
    const abort = new AbortController();
    const pending = fetch(`http://127.0.0.1${tv.path}/tv`, { signal: abort.signal });
    while (!events.length) await new Promise((r) => setTimeout(r, 5));
    tv.write(1, HEADER); // the header alone is not enough: it waits for more
    tv.write(1, Buffer.alloc(2000, 7));
    tv.write(99, Buffer.from('to nobody'));
    const res = await pending;
    assert.equal(res.headers.get('content-type'), 'video/x-matroska');
    const { value } = await res.body.getReader().read();
    assert.ok(Buffer.from(value).includes('23e383', 'hex'));
    abort.abort();
    while (events.length < 2) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(events, ['1 joins', '1 leaves, 0 left']);
  } finally { tv.close(); }
});
