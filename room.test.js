const test = require('node:test');
const assert = require('node:assert/strict');
const { VIDEO_DELAY } = require('./browser');
const { t } = require('./i18n');
const { clean, serveRoom } = require('./room');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// a test party and what a browser would do with it
async function openRoom(options) {
  const events = [], viewers = [], left = [];
  const room = await serveRoom({ max: 2, onViewer: (id) => viewers.push(id), onLeave: (id) => left.push(id), onEvent: (e) => events.push(e), ...options });
  const base = `http://127.0.0.1:${room.port}/${room.code}`;
  const call = (path, { body, cookie, ip, signal } = {}) => fetch(base + path, {
    method: body ? 'POST' : 'GET', signal, body: body && JSON.stringify(body),
    headers: { ...(body && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }), ...(ip && { 'CF-Connecting-IP': ip }) },
  });
  const join = async (name, password, ip) => {
    const res = await call('/join', { body: { name, password }, ip });
    return { status: res.status, data: await res.json(), setCookie: res.headers.get('set-cookie'), cookie: res.headers.get('set-cookie')?.split(';')[0] };
  };
  return { room, base, call, join, events, viewers, left };
}

// what a page does with the chat: each time, it asks for what is new since the last answer
function follow(call, { cookie }) {
  let seen = 0;
  return async function next() {
    const news = await (await call(`/chat?after=${seen}`, { cookie })).json();
    seen = news.now;
    return news;
  };
}

test('chat text and names arrive clean: no control characters or flipped text', () => {
  assert.equal(clean('  hello\n\tworld  ', 50), 'hello world');
  assert.equal(clean('a\u202eb\u0000c', 50), 'a b c');
  assert.equal(clean('👨‍👩‍👧 café', 50), '👨‍👩‍👧 café'); // compound emoji stay whole
  assert.equal(clean('<b>x</b>', 50), '<b>x</b>'); // untouched: the page shows it as text
  for (const bad of ['', '   ', 'x'.repeat(51), 7, null, {}]) assert.equal(clean(bad, 50), null);
});

test('getting in takes the code, a name, and the password, and only until the party is full', async () => {
  const { room, base, call, join } = await openRoom({ max: 1, password: 'secret' });
  try {
    const root = base.replace(/\/\w+$/, '');
    for (const url of [`${root}/`, `${root}/other`, `${base}x`, `${base}/`, `${base}/chat/x`]) assert.equal((await fetch(url)).status, 404, url);
    const page = await call('');
    assert.match(page.headers.get('content-security-policy'), /script-src 'sha256-[\w+/]+=*'/);
    assert.match(await page.text(), /Resync/);
    assert.deepEqual(await (await call('/info')).json(), { password: true, max: 1, people: 0, me: null });

    assert.equal((await join('', 'secret')).status, 400);
    assert.equal((await join('host', 'secret')).status, 400);
    assert.deepEqual(await join('Amy', 'wrong').then((r) => [r.status, r.data.error]), [403, 'Wrong password.']);
    const amy = await join('Amy', 'secret');
    assert.equal(amy.status, 200);
    assert.match(amy.setCookie, new RegExp(`^room=[\\w-]{32}; Path=/${room.code}; HttpOnly; SameSite=Strict$`)); // over http: no "Secure"
    assert.deepEqual(await join('Leo', 'secret').then((r) => [r.status, r.data.error]), [403, 'This party is full.']);
    // reloading the page does not cost them their spot or send them through the door again
    const again = await call('/join', { body: { name: 'Someone else' }, cookie: amy.cookie });
    assert.deepEqual([again.status, await again.json()], [200, { name: 'Amy' }]);
    assert.equal((await (await call('/info', { cookie: amy.cookie })).json()).me, 'Amy');

    for (const path of ['/chat', '/tv', '/tv/abc/init.mp4', '/tv/abc/tv.m3u8']) assert.equal((await call(path)).status, 401, path);
    for (const path of ['/tv', '/tv/', '/tv/abc.mp4', '/tv/abc/0.m4s']) assert.equal((await call(path, { cookie: amy.cookie })).status, 404, path);
    for (const path of ['/chat', '/health']) assert.equal((await call(path, { body: { text: 'hello' } })).status, 401, path);
    // JSON only: a form on another page cannot send messages
    const form = await fetch(`${base}/chat`, { method: 'POST', headers: { Cookie: amy.cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'text=hello' });
    assert.equal(form.status, 400);
    await assert.rejects(call('/join', { body: { name: 'x'.repeat(5000) } })); // a giant request is cut off without reading it all
  } finally { room.close(); }
});

test('each guest’s reports on their picture reach the host’s log, but not as many as they please', async () => {
  const reports = [], { room, call, join } = await openRoom({ onHealth: (browser, report) => reports.push(report) });
  try {
    const guests = [await join('Amy'), await join('Leo')];
    for (const { cookie } of [...guests, ...guests]) assert.equal((await call('/health', { cookie, body: { stalls: 1 } })).status, 204);
    assert.deepEqual(reports, [{ stalls: 1 }, { stalls: 1 }]);
  } finally { room.close(); }
});

test('five wrong passwords in a row make that connection wait a minute, not the others', async () => {
  const { room, join } = await openRoom({ password: 'secret', proxied: true });
  try {
    for (let i = 0; i < 5; i++) assert.equal((await join('Amy', `wrong${i}`, '203.0.113.7')).status, 403);
    assert.equal((await join('Amy', 'secret', '203.0.113.7')).status, 429);
    const leo = await join('Leo', 'secret', '198.51.100.2');
    assert.equal(leo.status, 200);
    assert.match(leo.setCookie, /; HttpOnly; SameSite=Strict; Secure$/); // through the tunnel the party goes over https
  } finally { room.close(); }
});

test('without the tunnel, making up the Cloudflare header is no way to keep trying passwords', async () => {
  const { room, join } = await openRoom({ password: 'secret' });
  try {
    for (let i = 0; i < 5; i++) assert.equal((await join('Amy', `wrong${i}`, `203.0.113.${i}`)).status, 403);
    assert.equal((await join('Amy', 'secret', '198.51.100.2')).status, 429); // the real connection is what counts
  } finally { room.close(); }
});

test('if another program is using the party’s fixed port, it says so', async () => {
  const first = await serveRoom({ max: 1, onViewer() {}, onLeave() {} });
  try {
    await assert.rejects(serveRoom({ max: 1, onViewer() {}, onLeave() {}, port: first.port }),
      new RegExp(`^Error: Another program is using port ${first.port}\\. Close it and start the party again\\.$`));
  } finally { first.close(); }
});

test('the chat reaches everyone and the host, and whoever comes in later sees what was said', async () => {
  const { room, call, join, events } = await openRoom({ max: 3, hold: 60, grace: 2000 });
  try {
    const amy = await join('Amy');
    const amyChat = follow(call, amy);
    const line = (m) => t(m.text, m.params); // what a page shows: the party's own messages come with the name apart
    const hello = await amyChat();
    assert.deepEqual([hello.people, hello.max, hello.idle, hello.start, hello.messages.map(line)], [['Amy'], 3, false, null, ['Amy joined']]);
    // with nothing new, the answer ends anyway (Cloudflare holds back the ones that stay open), and the next one goes on from there
    assert.deepEqual(await amyChat(), { ...hello, messages: [] });

    const said = amyChat(); // asked for before there was anything
    assert.equal((await call('/chat', { body: { text: '  hello <b>everyone</b> ' }, cookie: amy.cookie })).status, 204);
    assert.deepEqual((await said).messages.map((m) => [m.from, m.text, m.host]), [['Amy', 'hello <b>everyone</b>', undefined]]);
    assert.equal((await call('/chat', { body: { text: 'another' }, cookie: amy.cookie })).status, 429); // slow down
    await wait(450);
    assert.equal((await call('/chat', { body: { text: 'x'.repeat(501) }, cookie: amy.cookie })).status, 400);

    // what happens between two answers comes together in the next one
    room.say('welcome');
    const leo = await join('Leo');
    room.idle(true); // the host closed the app
    const news = await amyChat();
    assert.deepEqual(news.messages.map((m) => [m.text, m.from, m.host, m.params, m.system]),
      [['welcome', 'Host', true, undefined, undefined], ['{name} joined', undefined, undefined, { name: 'Leo' }, true]]);
    assert.deepEqual([news.people, news.idle], [['Amy', 'Leo'], true]);
    const all = ['Amy joined', 'hello <b>everyone</b>', 'welcome', 'Leo joined'];
    assert.deepEqual((await follow(call, leo)()).messages.map(line), all);
    // the TV shows the same
    assert.deepEqual(events.filter((e) => e.type === 'message').map(line), all);
  } finally { room.close(); }
});

test('each person gets a single picture: a new one replaces the last, and its start time reaches their chat', async () => {
  const { room, call, join, viewers, left } = await openRoom();
  try {
    const amy = await join('Amy');
    const amyChat = follow(call, amy), get = (name) => call(`/tv/${name}`, { cookie: amy.cookie });
    await amyChat();
    const first = get('abc/init.mp4'); // it waits for the recording to start
    while (!viewers.length) await wait(5);
    const part = Buffer.concat([Buffer.from('000007d0', 'hex'), Buffer.from('mdat'), Buffer.alloc(1992, 7)]);
    room.write(1, part.subarray(0, 900)); // half a part is not sent
    room.write(1, part.subarray(900));
    room.write(99, Buffer.from('to nobody'));
    const header = await first;
    assert.deepEqual([header.headers.get('content-type'), (await header.arrayBuffer()).byteLength], ['video/mp4', 2000]);
    room.started(1, 1797400000123);
    // the picture is held back to match the sound: its second 0 is from earlier
    assert.deepEqual((await amyChat()).start, { t: 1797400000123 - VIDEO_DELAY * 1000, n: 'abc' });

    const pending = get('abc/0.m4s');
    await wait(20);
    get('def/init.mp4').catch(() => {}); // "Resync"
    assert.equal((await pending).status, 410); // the last one ended
    assert.deepEqual([viewers, left], [[1, 2], [1]]);
    assert.equal((await get('abc/1.m4s')).status, 404); // and a late request for it does not take away the new one
    room.started(1, 5); // the old picture's time no longer counts
    room.started(2, 1797400009999);
    assert.deepEqual((await amyChat()).start, { t: 1797400009999 - VIDEO_DELAY * 1000, n: 'def' });
    assert.deepEqual([viewers, left], [[1, 2], [1]]);
  } finally { room.close(); }
});

test('direct viewing is only for a party on the home network, and each person gets a single picture', async () => {
  const { room, call, join, viewers, left } = await openRoom({ direct: true });
  try {
    const amy = await join('Amy');
    const offer = (name, cookie) => call(`/tv/${name}`, { body: { sdp: 'v=0\r\n' }, cookie });
    assert.equal((await offer('abc.rtc')).status, 401); // without joining
    assert.equal((await offer('abc.mp4', amy.cookie)).status, 404);
    const first = offer('abc.rtc', amy.cookie);
    while (!viewers.length) await wait(5);
    room.write(1, 'v=0\r\na=answer\r\n');
    assert.deepEqual(await (await first).json(), { sdp: 'v=0\r\na=answer\r\n' });
    const second = offer('def.rtc', amy.cookie); // "Resync": the new one replaces the last
    while (viewers.length < 2) await wait(5);
    assert.deepEqual(left, [1]);
    room.write(2, 'v=0\r\n');
    assert.equal((await second).status, 200);
    room.gone(2); // closed the page
    assert.deepEqual(left, [1, 2]);
  } finally { room.close(); }

  const away = await openRoom(); // over the internet, the usual one
  try {
    const leo = await away.join('Leo');
    assert.equal((await away.call('/tv/abc.rtc', { body: { sdp: 'v=0\r\n' }, cookie: leo.cookie })).status, 404);
    assert.deepEqual(away.viewers, []);
  } finally { away.room.close(); }
});

test('whoever closes the page leaves shortly after and frees up their spot; when the party ends, everyone finds out', async () => {
  const { room, call, join, events } = await openRoom({ max: 1, grace: 300 });
  try {
    const amy = await join('Amy');
    const { now } = await follow(call, amy)();
    const abort = new AbortController(), waiting = call(`/chat?after=${now}`, { cookie: amy.cookie, signal: abort.signal });
    await wait(400);
    assert.equal(events.some((e) => e.text === '{name} left'), false); // while the page waits for news, they are still here
    abort.abort();
    await assert.rejects(waiting);
    while (!events.some((e) => e.text === '{name} left')) await wait(10);
    assert.deepEqual(events.at(-1), { type: 'people', people: [], max: 1 });
    assert.equal((await call('/chat', { cookie: amy.cookie })).status, 401);

    const leo = await join('Leo'); // the spot is free now
    assert.equal(leo.status, 200);
    const leoChat = follow(call, leo);
    await leoChat();
    const last = leoChat();
    await wait(200);
    room.close();
    assert.deepEqual(await last, { closed: true });
  } finally { room.close(); }
});
