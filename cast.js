// Casts the TV to another device on the network: finds Google Cast receivers (Chromecast, Google TV, and TVs that have it built
// in), asks them to open the live video, and serves it over HTTP. The same link, in any browser, opens a page to watch the TV and
// control it (tv.html).
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const http = require('node:http');
const os = require('node:os');
const tls = require('node:tls');
const { loadPage, send, readJson, createViewers } = require('./browser');
const { t } = require('./i18n');
const { num, bytes, parse } = require('./proto');

// ---- Finding receivers ----

// It asks in both ways there are, because some devices only answer one: mDNS and SSDP (DIAL).
const label = (text) => Buffer.from([text.length, ...Buffer.from(text)]);
const MDNS = Buffer.concat([Buffer.from('000000000001000000000000', 'hex'),
  ...['_googlecast', '_tcp', 'local'].map(label), Buffer.from('00000c8001', 'hex')]);
const SSDP = Buffer.from(['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 1',
  'ST: urn:dial-multiscreen-org:service:dial:1', '', ''].join('\r\n'));

// Confirms it is a Cast receiver with a screen (not a speaker) and gets the name its owner gave it.
async function deviceInfo(host) {
  try {
    const res = await fetch(`http://${host}:8008/setup/eureka_info?params=name,device_info`, { signal: AbortSignal.timeout(2500) });
    const info = await res.json();
    return info.device_info?.capabilities?.display_supported === false ? null : { host, name: info.name || host };
  } catch { return null; }
}

async function findDevices() {
  const found = new Map(); // each one is asked as soon as it shows up
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i.family === 'IPv4' && !i.internal);
  const sockets = ips.map(({ address }) => {
    const s = dgram.createSocket('udp4');
    s.on('error', () => {}).on('message', (_msg, { address: host }) => { if (!found.has(host)) found.set(host, deviceInfo(host)); });
    s.bind(0, address, () => {
      const ask = () => { s.send(MDNS, 5353, '224.0.0.251'); s.send(SSDP, 1900, '239.255.255.250'); };
      try { s.setMulticastInterface(address); ask(); } catch { /* virtual network without multicast */ }
    });
    return s;
  });
  await new Promise((resolve) => setTimeout(resolve, 2500));
  for (const s of sockets) s.close();
  return (await Promise.all(found.values())).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}

// ---- Talking to the receiver (CASTV2 protocol) ----

const NS = 'urn:x-cast:com.google.cast.';
const PLAYER = 'CC1AD845'; // Google's standard player: every receiver has it

function castMessage(to, ns, data) {
  const msg = Buffer.concat([num(1, 0), bytes(2, 'noctive-tv'), bytes(3, to), bytes(4, NS + ns), num(5, 0), bytes(6, JSON.stringify(data))]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(msg.length);
  return Buffer.concat([size, msg]);
}
function castReader(onMessage) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE(0)) {
      const end = 4 + buf.readUInt32BE(0);
      const msg = parse(buf.subarray(4, end));
      buf = buf.subarray(end);
      if (msg[6]) onMessage(String(msg[2]), JSON.parse(String(msg[6])));
    }
  };
}

// mediaUrl gets the IP this PC reaches the device from. Resolves once the video is showing there and returns how to stop it;
// onEnd reports if the other side cuts it off later.
function castTo({ host, port = 8009 }, mediaUrl, onEnd) {
  return new Promise((resolve, reject) => {
    let session = null, playing = false, done = false, requestId = 0;
    const socket = tls.connect({ host, port, rejectUnauthorized: false }); // each device signs its own certificate
    const send = (to, ns, data) => socket.write(castMessage(to, ns, { requestId: ++requestId, ...data }));
    const beat = setInterval(() => send('receiver-0', 'tp.heartbeat', { type: 'PING' }), 5000);
    const finish = (why) => {
      if (done) return;
      done = true;
      clearInterval(beat);
      clearTimeout(limit);
      if (session && !socket.destroyed) send('receiver-0', 'receiver', { type: 'STOP', sessionId: session.sessionId });
      socket.end();
      if (playing) onEnd(why);
      else reject(new Error(why));
    };
    const limit = setTimeout(() => finish(t('didn’t start playing. If Windows asked for network permission, accept it and try again.')), 30000);
    // it answers every heartbeat: 15 s of silence means it was turned off or left the network
    socket.setTimeout(15000, () => finish(t('stopped responding.')));
    socket.on('error', (e) => finish(t('couldn’t connect ({reason}).', { reason: e.code || e.message }))).on('close', () => finish(t('lost the connection.')));
    socket.on('secureConnect', () => {
      send('receiver-0', 'tp.connection', { type: 'CONNECT' });
      send('receiver-0', 'receiver', { type: 'LAUNCH', appId: PLAYER });
    });
    socket.on('data', castReader((from, msg) => {
      if (msg.type === 'PING') return send(from, 'tp.heartbeat', { type: 'PONG' });
      if (/^(LAUNCH_ERROR|LOAD_FAILED|LOAD_CANCELLED|INVALID_REQUEST)$/.test(msg.type)) return finish(t('couldn’t open the video.'));
      if (msg.type === 'RECEIVER_STATUS') {
        const app = msg.status?.applications?.find((a) => a.appId === PLAYER);
        if (session && app?.sessionId !== session.sessionId) { session = null; return finish(t('stopped from the device.')); }
        if (session || !app?.transportId) return;
        session = app;
        send(app.transportId, 'tp.connection', { type: 'CONNECT' });
        send(app.transportId, 'media', { type: 'LOAD', sessionId: app.sessionId, autoplay: true, media: {
          contentId: mediaUrl(socket.localAddress), contentType: 'video/x-matroska', streamType: 'LIVE',
          metadata: { metadataType: 0, title: 'Noctive TV' },
        } });
      }
      if (msg.type === 'MEDIA_STATUS') {
        const state = msg.status?.[0];
        if (state?.playerState === 'PLAYING' && !playing) {
          playing = true;
          clearTimeout(limit);
          resolve({ stop: () => finish('') });
        } else if (state?.playerState === 'IDLE' && state.idleReason) finish(playing ? t('stopped from the device.') : t('couldn’t open the video.'));
      }
    }));
  });
}

// ---- Serving the video ----

// The window's recorder leaves two facts undeclared. They are added to the Matroska header, each on its own track (by TrackType):
const HEADER_FIXES = {
  838101: Buffer.from('23e3838401fca055', 'hex'), // video: 30 frames per second; without this the receiver takes 2 s longer to start
  838102: Buffer.from('56aa840f7f4900', 'hex'), // audio: the 260 ms it takes to leave Android and sit in its margin (screen.js); without this it trails the picture
};
function fixHeader(head) {
  // in an EBML size, the first byte says how many bytes it takes up
  const sizeAt = (at) => { const length = Math.clz32(head[at]) - 23; return { body: at + length, value: head.readUIntBE(at, length) - 2 ** (7 * length) }; };
  const size = (value) => { const b = Buffer.alloc(4); b.writeUInt32BE(value + 2 ** 28); return b; };
  const tracks = head.indexOf('1654ae6b', 'hex');
  if (tracks < 0) return head;
  const { body: start, value: length } = sizeAt(tracks + 4), end = start + length, out = [];
  for (let at = start; at < end;) {
    const { body, value } = sizeAt(at + 1), entry = head.subarray(body, body + value);
    const extra = Object.entries(HEADER_FIXES).find(([type]) => entry.includes(type, 'hex'))?.[1] ?? Buffer.alloc(0);
    out.push(Buffer.from([0xae]), size(value + extra.length), extra, entry);
    at = body + value;
  }
  const fixed = Buffer.concat(out);
  return Buffer.concat([head.subarray(0, tracks + 4), size(fixed.length), fixed, head.subarray(end)]);
}

const randomCode = (length) => Array.from(crypto.randomBytes(length), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

// For the Chromecast: the start is held until the whole header is there (about 230 bytes), to fix it.
function matroskaWriter(res) {
  let head = Buffer.alloc(0);
  return (chunk) => {
    if (head) {
      head = Buffer.concat([head, chunk]);
      if (head.length < 1000) return;
      chunk = fixHeader(head);
      head = null;
    }
    res.write(chunk);
  };
}

// The code in the link keeps people on the network from walking in uninvited: whoever has it can watch the TV and control it too.
// The page watches it directly (tv/n.rtc) or, if that is not possible, through the usual recording (tv/n/…).
// remote: { input(events), apps(), open(pkg), health(browser, report) }, what can be done from the page.
async function serveTv({ onViewer, onLeave, remote }) {
  const code = randomCode(6), page = loadPage('tv.html');
  const viewers = createViewers({ onViewer, onLeave });
  const server = http.createServer(async (req, res) => {
    const url = req.url.split('?')[0], path = url.slice(code.length + 2);
    if (url !== `/${code}` && !url.startsWith(`/${code}/`)) return send(res, 404);
    try {
      switch (`${req.method} ${path}`) {
        case 'GET ': return page(req, res);
        case 'GET tv': return viewers.stream(res, { 'Content-Type': 'video/x-matroska', 'Access-Control-Allow-Origin': '*' }, matroskaWriter(res));
        case 'GET apps': return send(res, 200, await remote.apps());
        case 'POST input': {
          const events = await readJson(req, 16384);
          if (!Array.isArray(events)) throw new Error('Invalid request.');
          remote.input(events);
          return send(res, 204);
        }
        case 'POST health':
          remote.health(String(req.headers['user-agent']).slice(0, 200), await readJson(req, 1024));
          return send(res, 204);
        case 'POST open':
          await remote.open(String((await readJson(req)).pkg));
          return send(res, 204);
        default:
          if (req.method === 'POST' && /^tv\/\w{1,32}\.rtc$/.test(path)) return void await viewers.direct(req, res);
          return req.method === 'GET' && path.startsWith('tv/') ? void viewers.serve(res, path.slice(3)) : send(res, 404);
      }
    } catch (error) {
      if (!res.headersSent && !res.destroyed) send(res, 400, { error: error.message });
    }
  });
  await new Promise((resolve, reject) => {
    // fixed port, so the link is easy to type; if it is taken, any other
    server.once('error', () => { server.once('error', reject); server.listen(0, resolve); });
    server.listen(8099, resolve);
  });
  return {
    path: `:${server.address().port}/${code}`,
    write: viewers.write,
    gone: viewers.gone,
    close() { viewers.close(); server.close(); setTimeout(() => server.closeAllConnections(), 500); },
  };
}

// This PC's IP on the home network: the one it would use to go online (nothing is sent).
const lanAddress = () => new Promise((resolve, reject) => {
  const s = dgram.createSocket('udp4');
  s.on('error', () => { s.close(); reject(new Error(t('This PC isn’t connected to a network.'))); });
  s.connect(53, '8.8.8.8', () => { resolve(s.address().address); s.close(); });
});

module.exports = { findDevices, castMessage, castReader, castTo, fixHeader, randomCode, serveTv, lanAddress };
