// A watch party over the internet: the TV's picture and a chat, for anyone with the link (and the password, if there is one). This PC
// only serves it to itself (127.0.0.1): people outside come in through the tunnel (tunnel.js), which closes along with the party.
const crypto = require('node:crypto');
const { EventEmitter, once } = require('node:events');
const http = require('node:http');
const { randomCode } = require('./cast');
const { loadPage, send, readJson, VIDEO_DELAY, createViewers } = require('./browser');
const { t, en } = require('./i18n');

// each person gets a recording of their own: more than this weighs on the PC's processor and upload bandwidth
const MAX_PEOPLE = 10;
const LIMITS = { name: 24, text: 500, password: 64, history: 100 };
const TRIES = 5; // wrong passwords in a row before having to wait a minute

// Without control characters, direction changes (the ones that flip the text), or extra spaces; null if nothing is left or it is too
// long.
function clean(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/g, ' ').trim();
  return text && text.length <= max ? text : null;
}
const digest = (text) => crypto.createHash('sha256').update(String(text)).digest();
const samePassword = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

// max: how many people can be in at once, not counting the host. onViewer and onLeave: the ones from createViewers, with one picture
// per person. onEvent gets the messages and who is in, to show them on the TV. onHealth(browser, report): how each person's picture is
// doing.
// hold: how long an answer to the chat waits for something new; Cloudflare gives up on one after 100 s.
// grace: a brief cut (switching Wi-Fi) does not kick anyone out, because the page asks again by itself.
// host and port: where it listens. proxied: the only way in is the Cloudflare tunnel (over https, with the visitor's IP in a header);
// without the tunnel anyone could make up that header, and the connection is http, unencrypted.
// direct: the party is on the home network and can be watched directly (WebRTC).
async function serveRoom({ max, password = '', onViewer, onLeave, onEvent = () => {}, onHealth = () => {}, hold = 25000, grace = 10000,
  host = '127.0.0.1', port = 0, proxied = false, direct = false }) {
  const code = randomCode(12), page = loadPage('room.html');
  const members = new Map(); // cookie token → { name, waiting, video, gone, last, reported }
  const watching = new Map(); // picture number → who is watching it
  const history = [];
  const tries = new Map(); // IP → wrong passwords
  let open = true, idle = false;
  const viewers = createViewers({ onViewer, onLeave(id, left) {
    const m = watching.get(id);
    watching.delete(id);
    if (m?.video?.id === id) m.video = null;
    onLeave(id, left);
  } });

  const people = () => [...members.values()].map((m) => m.name);
  // Every change has a number. A page says the last one it knows, and its answer waits until there is something newer: whole answers,
  // because a Cloudflare quick tunnel never delivers the ones that stay open (server-sent events).
  const news = new EventEmitter().setMaxListeners(0);
  let now = 1;
  const changed = () => { now++; news.emit('change'); };
  function post(msg) {
    history.push({ ...msg, number: now + 1 });
    if (history.length > LIMITS.history) history.shift();
    changed();
    onEvent({ type: 'message', ...msg });
  }
  // messages from the party itself travel in English, and each page shows them in its own language
  const announce = (text, params) => { post({ text, params, system: true }); onEvent({ type: 'people', people: people(), max }); };
  function leave(token) {
    const m = members.get(token);
    if (!m) return;
    members.delete(token);
    clearTimeout(m.gone);
    m.video?.stop();
    announce(en('{name} left'), { name: m.name });
  }
  const leaveLater = (token, m) => { clearTimeout(m.gone); m.gone = setTimeout(() => leave(token), grace); };

  async function join(req, res, me) {
    if (me) return send(res, 200, { name: me.name }); // reloaded the page: they keep their spot
    const ip = (proxied && req.headers['cf-connecting-ip']) || req.socket.remoteAddress;
    if (tries.get(ip)?.until > Date.now()) return send(res, 429, { error: en('Too many tries. Wait a minute and try again.') });
    const body = await readJson(req);
    const name = clean(body.name, LIMITS.name);
    if (!name) return send(res, 400, { error: en('Enter your name (up to {max} characters).'), max: LIMITS.name });
    if (/^(host|anfitri[oó]n|h[oô]te|anfitri[aã]o)$/i.test(name)) return send(res, 400, { error: en('That name belongs to the host. Pick another one.') });
    if (password && !samePassword(body.password ?? '', password)) {
      const n = (tries.get(ip)?.n ?? 0) + 1;
      if (tries.size > 1000) tries.clear(); // does not grow without limit if someone tries from many IPs
      tries.set(ip, n >= TRIES ? { n: 0, until: Date.now() + 60000 } : { n });
      return send(res, 403, { error: en('Wrong password.') });
    }
    tries.delete(ip);
    if (members.size >= max) return send(res, 403, { error: en('This party is full.') });
    const token = crypto.randomBytes(24).toString('base64url');
    const m = { name, waiting: 0, video: null, gone: null, last: 0, reported: 0 };
    members.set(token, m);
    leaveLater(token, m); // if they never get to open the chat, their spot frees up by itself
    // with "Secure", a browser does not keep a cookie that arrives over http: it is only set when the party goes over https
    res.setHeader('Set-Cookie', `room=${token}; Path=/${code}; HttpOnly; SameSite=Strict${proxied ? '; Secure' : ''}`);
    send(res, 200, { name: name });
    announce(en('{name} joined'), { name });
  }

  async function chat(req, res, token, m) {
    const seen = Number(req.url.split('?after=')[1]) || 0;
    clearTimeout(m.gone);
    m.waiting++;
    res.on('close', () => { if (!--m.waiting && members.get(token) === m) leaveLater(token, m); });
    if (seen === now) await once(news, 'change', { signal: AbortSignal.timeout(hold) }).catch(() => {});
    if (!open) return send(res, 200, { closed: true });
    const { n, t } = m.video ?? {};
    send(res, 200, { now, idle, people: people(), max, messages: history.filter((msg) => msg.number > seen), start: t ? { t, n } : null });
  }

  async function say(req, res, m) {
    if (Date.now() - m.last < 400) return send(res, 429, { error: en('Slow down a little.') });
    m.last = Date.now(); // before reading: two messages at once do not get through either
    const text = clean((await readJson(req)).text, LIMITS.text);
    if (!text) return send(res, 400, { error: en('Messages can be 1 to {max} characters long.'), max: LIMITS.text });
    post({ from: m.name, text });
    send(res, 204);
  }

  // one picture per person: a new one (another tab or "Resync") replaces the last. n (the first part of the name) is picked by the page
  // and comes back with the start time, so it is not mistaken for an earlier picture's
  async function video(req, res, m, name) {
    const v = req.method === 'POST' ? await viewers.direct(req, res) : viewers.serve(res, name);
    if (!v) return; // one more piece of the one they are already watching
    m.video?.stop();
    m.video = { ...v, n: name.split(/[./]/)[0], t: null };
    watching.set(v.id, m);
  }

  const server = http.createServer(async (req, res) => {
    const [, room, action = '', file] = req.url.split('?')[0].match(/^\/(\w+)(?:\/(\w+)(?:\/([\w./]+))?)?$/) ?? [];
    if (!open || room !== code || (file && action !== 'tv')) return send(res, 404);
    const token = req.headers.cookie?.match(/(?:^|;\s*)room=([\w-]+)/)?.[1];
    const me = token ? members.get(token) : undefined;
    try {
      switch (`${req.method} ${action}`) {
        case 'GET ': return page(req, res);
        case 'GET info': return send(res, 200, { password: Boolean(password), max, people: members.size, me: me?.name ?? null });
        case 'GET time': return send(res, 200, { now: Date.now() });
        case 'POST join': return await join(req, res, me);
        case 'GET chat': return me ? await chat(req, res, token, me) : send(res, 401, { error: en('Join the party first.') });
        case 'POST chat': return me ? await say(req, res, me) : send(res, 401, { error: en('You’re no longer in the party. Join again.') });
        case 'POST health':
          // the page reports every 15 s: anyone who sends more does not get to fill the host's disk
          if (me && Date.now() - me.reported > 10000) {
            me.reported = Date.now();
            onHealth(String(req.headers['user-agent']).slice(0, 200), await readJson(req, 1024));
          }
          return send(res, me ? 204 : 401);
        case 'GET tv': return me && file ? await video(req, res, me, file) : send(res, me ? 404 : 401);
        case 'POST tv': return me && direct && /^\w{1,32}\.rtc$/.test(file) ? await video(req, res, me, file) : send(res, me ? 404 : 401);
        default: return send(res, 404);
      }
    } catch (error) {
      if (!res.headersSent && !res.destroyed) send(res, 400, { error: error.message });
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, host, resolve)).catch((error) => {
    throw error.code === 'EADDRINUSE' ? new Error(t('Another program is using port {port}. Close it and start the party again.', { port })) : error;
  });

  return {
    code,
    port: server.address().port,
    write: viewers.write,
    gone: viewers.gone,
    // This picture's recording started at t (the PC's time): the page uses it to work out how far behind it is. The picture is held back to
    // match the sound, so its second 0 is from slightly earlier.
    started(id, t) {
      const m = watching.get(id);
      if (m?.video?.id !== id) return;
      m.video.t = t - VIDEO_DELAY * 1000;
      changed();
    },
    // whether no app is open, so there is nothing to see
    idle(value) { if (value !== idle) { idle = value; changed(); } },
    say(text) {
      const message = clean(text, LIMITS.text);
      if (message) post({ from: en('Host'), text: message, host: true });
    },
    // tells everyone, and gives the message half a second to arrive before cutting the connection
    close() {
      if (!open) return;
      open = false;
      news.emit('change');
      for (const m of members.values()) clearTimeout(m.gone);
      members.clear();
      viewers.close();
      server.close();
      setTimeout(() => server.closeAllConnections(), 500);
    },
  };
}

module.exports = { MAX_PEOPLE, LIMITS, clean, serveRoom };
