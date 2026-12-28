const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { loadPage, mp4Parts, pieceFeed, createViewers, isLan, onlyThere, VIDEO_DELAY } = require('./browser');
const { LANGUAGES } = require('./i18n');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// a live MP4 like the recorder's: a header with a sound track (1) and a picture track (2), and pieces with both
const u32 = (...n) => { const b = Buffer.alloc(4 * n.length); n.forEach((v, i) => b.writeUInt32BE(v, 4 * i)); return b; };
const box = (type, ...content) => { const body = Buffer.concat(content); return Buffer.concat([u32(body.length + 8), Buffer.from(type), body]); };
const track = (id, kind, scale) => box('trak', box('tkhd', u32(0, 0, 0, id)), box('mdia', box('mdhd', u32(0x01000000, 0, 0, 0, 0, scale)), box('hdlr', u32(0, 0), Buffer.from(kind))));
const HEADER = Buffer.concat([box('ftyp', Buffer.from('iso5')), box('moov', track(1, 'soun', 48000), track(2, 'vide', 30000))]);
const run = (ticks) => box('trun', u32(0x01000301, ticks.length, 0), ...ticks.map((t) => u32(t, 99))); // each frame: duration and size
const traf = (id, start, ticks) => box('traf', box('tfhd', u32(0x20020, id)), id === 1 ? box('tfdt', u32(0, start)) : box('tfdt', u32(0x01000000, 0, start)), run(ticks));
// half-second piece n: its times jitter like the real recorder's (the sound comes up 24 units short at the end)
const SHAKE = [0, 90, -110, 60, -40, 120, -120, 30, -70, 100, -90, 50, 10, -30, 80, 0];
function piece(n) {
  const frames = SHAKE.map((d, i) => 15000 * n + 1000 * i + (i === 15 ? 0 : d)); // 15 frames of 1/30 s
  return Buffer.concat([box('moof', traf(1, 24000 * n, [...Array(22).fill(1023), 24000 - 22 * 1023 - 24]), traf(2, 15000 * n, frames.slice(1).map((t, i) => t - frames[i]))), box('mdat', Buffer.alloc(50, n))]);
}
// the times of each track in a piece: when it starts and how long each frame lasts
function times(part) {
  const read = (i) => { const tfdt = part.indexOf('tfdt', i) + 4, trun = part.indexOf('trun', tfdt) + 4, n = part.readUInt32BE(trun + 4); return { at: tfdt, start: part.readUInt32BE(tfdt + (part[tfdt] ? 8 : 4)), ticks: Array.from({ length: n }, (_, k) => part.readUInt32BE(trun + 12 + 8 * k)) }; };
  const sound = read(0);
  return [sound, read(sound.at)];
}

test('the MP4 comes out in whole parts even if it arrives byte by byte, and each part says how long it lasts', () => {
  for (const size of [1, 70, 1e6]) {
    const got = [], write = mp4Parts((part, seconds) => got.push([Buffer.from(part), seconds])), all = Buffer.concat([HEADER, piece(0), piece(1), piece(2)]);
    for (let i = 0; i < all.length; i += size) write(all.subarray(i, i + size));
    assert.deepEqual(got.map(([part]) => part.length), [HEADER, piece(0), piece(1), piece(2)].map((p) => p.length));
    assert.deepEqual(got[0], [HEADER, 0]);
    assert.ok(Math.abs(got[1][1] - 0.5 - VIDEO_DELAY) < 0.01 && Math.abs(got[2][1] - 0.5) < 0.01, got.map((g) => g[1]).join());
  }
});

test('the times come out even: continuous sound and a picture on Android’s beat, held back to match', () => {
  const parts = [], write = mp4Parts((part, seconds) => { if (seconds) parts.push(times(part)); });
  write(Buffer.concat([HEADER, ...Array.from({ length: 8 }, (_, n) => piece(n))]));
  let sound = 0, image = 0;
  parts.forEach(([s, v], n) => {
    assert.deepEqual([s.start, v.start], [sound, image], `piece ${n}: starts where the last one ended`);
    assert.ok(s.ticks.every((t) => t === 1024));
    sound += 1024 * s.ticks.length;
    v.ticks.forEach((t, i) => {
      const want = n || i ? 1000 : 1000 + VIDEO_DELAY * 30000; // 1/30 s; the first frame also lasts the delay
      assert.ok(Math.abs(t - want) <= 12, `piece ${n}, frame ${i}: ${t}`); // less than half a millisecond
      image += t;
    });
  });
  // a real break in the sound is not covered up: it jumps to where it belongs
  const after = []; const again = mp4Parts((part, seconds) => { if (seconds) after.push(times(part)[0].start); });
  again(Buffer.concat([HEADER, piece(0), piece(3)]));
  assert.deepEqual(after, [0, 72000]);
});

// an answer to a page, with what it needs of an http.ServerResponse
function answer() {
  const res = Object.assign(new EventEmitter(), {
    headersSent: false,
    writeHead(status, headers) { Object.assign(res, { headersSent: true, status, headers }); return res; },
    end(body) { res.body = body; res.emit('close'); },
  });
  return res;
}
const asker = (feed) => async (name) => { const res = answer(); await feed.serve(res, name); return res; };

test('each piece is a whole answer, and one asked for early waits until the recorder finishes it', async () => {
  let gone = 0;
  const feed = pieceFeed(500, () => { gone++; }), ask = asker(feed);
  const early = Promise.all(['init.mp4', '0.m4s', '1.m4s'].map(ask));
  feed.write(Buffer.concat([HEADER, piece(0), piece(1).subarray(0, 40)]));
  assert.equal(await Promise.race([early, wait(30)]), undefined); // half a piece is not sent
  feed.write(piece(1).subarray(40));
  const [header, first, second] = await early;
  assert.deepEqual(header.body, HEADER);
  assert.deepEqual([first.body.at(-1), second.body.at(-1)], [0, 1]);
  assert.deepEqual([second.status, second.headers['Content-Length'], second.headers['X-Piece']], [200, piece(1).length, 0.5]);

  for (let n = 2; n < 40; n++) feed.write(piece(n));
  assert.equal((await ask('39.m4s')).body.at(-1), 39);
  for (const name of ['0.m4s', '50.m4s', 'm4s', '-1.m4s', 'other']) assert.equal((await ask(name)).status, 404, name); // too old, or not coming soon
  const pending = ask('40.m4s');
  feed.close();
  assert.equal((await pending).status, 410);
  assert.equal(gone, 0);
});

test('HLS: the list waits for three pieces and keeps the latest', async () => {
  const feed = pieceFeed(1000, () => {}), ask = asker(feed);
  try {
    feed.write(Buffer.concat([HEADER, piece(0), piece(1)]));
    const list = ask('tv.m3u8');
    assert.equal(await Promise.race([list, wait(30)]), undefined);
    feed.write(piece(2));
    const { status, headers, body } = await list;
    assert.deepEqual([status, headers['Content-Type']], [200, 'application/vnd.apple.mpegurl']);
    assert.match(body, /^#EXTM3U\n[\s\S]*#EXT-X-MEDIA-SEQUENCE:0\n[\s\S]*#EXT-X-MAP:URI="init\.mp4"\n#EXTINF:0\.73\d,\n0\.m4s\n#EXTINF:0\.\d+,\n1\.m4s\n#EXTINF:0\.\d+,\n2\.m4s\n$/);
    for (let n = 3; n < 12; n++) feed.write(piece(n));
    assert.match((await ask('tv.m3u8')).body, /SEQUENCE:4\n[\s\S]*\n11\.m4s\n$/);
    assert.equal((await ask('3.m4s')).body.at(-1), 3); // just off the list: someone may still be on their way to it
  } finally { feed.close(); }
});

test('whoever leaves while waiting, or stops asking, is gone, and each name is a single recording', async () => {
  let gone = 0;
  const feed = pieceFeed(500, () => { gone++; }, 30), ask = asker(feed);
  const header = ask('init.mp4');
  await wait(80);
  assert.equal(gone, 0); // Android may take a while to show something
  feed.write(HEADER);
  await header;
  await wait(80);
  assert.equal(gone, 1);
  const closing = answer();
  feed.serve(closing, '0.m4s');
  closing.emit('close');
  assert.equal(gone, 2);
  const come = [], left = [], viewers = createViewers({ onViewer: (id, options) => come.push([id, options.videoKeyFrameIntervalDuration]), onLeave: (id, n) => left.push([id, n]) });
  assert.equal(viewers.serve(answer(), 'abc/0.m4s'), undefined); // without having asked for the list or the header
  assert.equal(viewers.serve(answer(), 'abc/tv.m3u8').id, 1);
  assert.equal(viewers.serve(answer(), 'abc/tv.m3u8'), undefined);
  assert.equal(viewers.serve(answer(), 'def/init.mp4').id, 2);
  for (const bad of ['', 'abc', 'a b/init.mp4', '../init.mp4', 'abc/x/init.mp4', `${'x'.repeat(33)}/init.mp4`]) assert.equal(viewers.serve(answer(), bad), undefined, bad);
  assert.deepEqual(come, [[1, 1000], [2, 333]]);
  viewers.close();
  assert.deepEqual(left, [[1, 1], [2, 0]]);
});

test('direct: only from the home network, and the TV’s answer carries only its addresses on that network', async () => {
  const lan = ['192.168.0.20', '::ffff:10.0.0.5', '172.20.1.1', '169.254.3.4', 'fe80::1', 'fd12::7', '127.0.0.1', '::1'];
  for (const ip of lan) assert.equal(isLan(ip), true, ip);
  for (const ip of ['203.0.113.9', '172.32.0.1', '100.64.0.1', '8.8.8.8', '2001:db8::1', '', undefined]) assert.equal(isLan(ip), false, ip);

  const offers = [], left = [];
  const viewers = createViewers({ onViewer: (id, options) => offers.push([id, options]), onLeave: (id, n) => left.push([id, n]) });
  const request = (body, remoteAddress, localAddress = '10.1.2.3') => Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),
    { headers: { 'content-type': 'application/json' }, socket: { remoteAddress, localAddress } });
  const response = () => {
    const res = {};
    res.done = new Promise((resolve) => Object.assign(res, {
      writeHead(status) { res.status = status; return res; },
      end(body) { res.body = body && JSON.parse(body); resolve(res); },
    }));
    return res;
  };
  const OFFER = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n';
  // the TV has more addresses (WSL, virtual machines) that the other device cannot reach
  const ANSWER = ['v=0', 'a=candidate:1 1 udp 2122260223 10.1.2.3 50000 typ host', 'a=candidate:2 1 udp 2122194687 172.31.80.1 50001 typ host',
    'a=candidate:3 1 tcp 1518280447 10.1.2.3 9 typ host tcptype active', 'a=end-of-candidates', ''].join('\r\n');

  const away = response();
  assert.equal(await viewers.direct(request({ sdp: OFFER }, '203.0.113.9'), away), undefined);
  assert.equal((await away.done).status, 409); // from outside, the TV is not even asked
  assert.deepEqual(offers, []);

  const res = response();
  const { id } = await viewers.direct(request({ sdp: OFFER }, '::ffff:10.1.2.40', '::ffff:10.1.2.3'), res);
  assert.deepEqual(offers, [[1, { direct: OFFER }]]);
  viewers.write(id, ANSWER);
  viewers.write(id, 'v=0\r\n'); // it answers only once
  const { status, body } = await res.done;
  assert.equal(status, 200);
  assert.deepEqual(body.sdp.split('\r\n').filter((l) => l.startsWith('a=candidate')).map((l) => l.split(' ')[4]), ['10.1.2.3', '10.1.2.3']);
  assert.equal(onlyThere(ANSWER, '127.0.0.1'), ANSWER); // from this same PC none match: they all go

  for (const bad of [{ sdp: 5 }, { sdp: 'hello' }, {}]) await assert.rejects(viewers.direct(request(bad, '10.1.2.40'), response()), /Invalid/);
  viewers.gone(id); // the window reports they left
  assert.deepEqual(left, [[1, 0]]);

  const pending = response(); // the TV stops casting before it answers
  await viewers.direct(request({ sdp: OFFER }, '10.1.2.40'), pending);
  viewers.close();
  assert.equal((await pending.done).status, 410);
  assert.deepEqual(left, [[1, 0], [2, 0]]);
});

// what a browser asking for that language gets: its page and its security policy
function open(page, language) {
  let csp, html;
  page({ headers: { 'accept-language': language } }, { writeHead(_status, headers) { csp = headers['Content-Security-Policy']; return this; }, end(body) { html = body; } });
  return { csp, html };
}

test('in every language, the pages run only their own scripts, and browsers from 2018 understand them', () => {
  for (const file of ['tv.html', 'room.html']) {
    const page = loadPage(file);
    for (const language of Object.keys(LANGUAGES)) {
      const { csp, html } = open(page, language), where = `${file} in ${language}`;
      assert.ok(html.includes(`<html lang="${language}">`), where);
      const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      assert.equal(scripts.length, file === 'room.html' ? 4 : 3, where);
      assert.match(scripts[0], /function translatePage/); // the languages and the player are inlined
      assert.match(scripts[1], /function livePlayer/);
      if (file === 'room.html') assert.match(scripts[2], /function chatOnPicture/);
      assert.doesNotMatch(html, /<script src|<link rel="stylesheet"/, where); // nothing is left out: guests can't ask for more files
      for (const code of scripts) {
        assert.ok(csp.includes(`'sha256-${createHash('sha256').update(code).digest('base64')}'`), where);
        const bare = code.replace(/\/\/.*$/gm, '').replace(/^setTexts\(.*$/m, ''); // the translations are text, not code
        assert.equal(/\?\.(?!\d)|\?\?|\|\|=|&&=|\.at\(|\.flat|replaceChildren|replaceAll|fromEntries/.exec(bare)?.[0], undefined, where);
      }
    }
  }
});

test('each visitor gets the page in the first language they ask for that we have, or in English', () => {
  const page = loadPage('tv.html');
  for (const [asked, got] of [['es-CL,es;q=0.9,en;q=0.8', 'es'], ['pt-PT', 'pt-BR'], ['FR', 'fr'], ['de-ES,de;q=0.9,fr;q=0.5', 'fr'], ['en-US,en;q=0.9,es;q=0.8', 'en'],
    ['ja', 'en'], ['*', 'en'], ['', 'en'], [undefined, 'en']]) assert.match(open(page, asked).html, new RegExp(`<html lang="${got}">`), asked);
});