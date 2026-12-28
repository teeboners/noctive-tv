// What the two pages a browser opens to watch the TV have in common: the cast link's (cast.js) and the watch party's (room.js).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { LANGUAGES } = require('./i18n');

// ---- Pages and requests ----

const BASE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

// The page with its scripts and the chat's styles inlined, one version per language, chosen by what the browser asks for. Only its own scripts run,
// exactly as they are: text with HTML in it could not execute anything. The browser computes the hash with line breaks as \n, even
// if the file has them as \r\n.
function loadPage(file) {
  const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/\r\n?/g, '\n');
  const versions = Object.fromEntries(Object.keys(LANGUAGES).map((language) => {
    const texts = language === 'en' ? {} : require(`./locales/${language}.json`);
    const html = read(file).replace('<html lang="en">', `<html lang="${language}">`)
      .replace('<script src="i18n.js"></script>', () => `<script>\n${read('i18n.js')}setTexts(${JSON.stringify(texts).replace(/</g, '\\u003c')});\n</script>`)
      .replace('<link rel="stylesheet" href="themes/overlay.css">', () => `<style>\n${read('themes/overlay.css')}</style>`)
      .replace(/<script src="((?:player|overlay)\.js)"><\/script>/g, (tag, name) => `<script>\n${read(name)}</script>`);
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
      .map(([, code]) => `'sha256-${crypto.createHash('sha256').update(code).digest('base64')}'`);
    return [language, { html, headers: { ...BASE, 'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; script-src ${scripts.join(' ')}; style-src 'unsafe-inline'; connect-src 'self'; `
        + "media-src 'self' blob:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" } }];
  }));
  return (req, res) => {
    const { html, headers } = versions[pickLanguage(req.headers['accept-language'])];
    res.writeHead(200, headers).end(html);
  };
}
// "es-CL,es;q=0.9,en;q=0.8" → es: browsers list them in order of preference
function pickLanguage(accepted = '') {
  const codes = Object.keys(LANGUAGES), wanted = accepted.toLowerCase().split(',').map((tag) => tag.trim().split(/[-;]/)[0]);
  return wanted.map((tag) => codes.find((code) => code.slice(0, 2) === tag)).find(Boolean) ?? 'en';
}

function send(res, status, data) {
  res.writeHead(status, { ...BASE, ...(data && { 'Content-Type': 'application/json' }) });
  res.end(data && JSON.stringify(data));
}
// JSON only: a form on another page cannot send it without the browser asking first
function readJson(req, max = 4096) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return reject(new Error('Invalid request.'));
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) { reject(new Error('Request too long.')); req.destroy(); } else chunks.push(chunk);
    });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks)) ?? {}); } catch { reject(new Error('Invalid request.')); } });
    req.on('error', reject);
  });
}

// ---- MP4 video ----

// H.264 and AAC in MP4 is the only thing every browser plays: Safari cannot read the Chromecast's Matroska. The recorder hands
// over the MP4 in pieces that start with a full frame, each one only when it is finished: their length (ms) is how far behind
// the picture runs. Longer ones put it further behind, and shorter ones look worse.
const PIECE = 333;
const recording = (ms) => ({ mimeType: 'video/mp4;codecs=avc1.640029,mp4a.40.2', videoKeyFrameIntervalDuration: ms });

// Sound takes a while to leave Android and then waits in its margin (screen.js), and in MP4 both tracks start at 0: the picture is
// held back to match. Measured with a flash and a beep. (In Matroska it goes in the header: cast.js.)
const VIDEO_DELAY = 0.23;

// complete MP4 boxes between at and end: 4 bytes of length, 4 of type, and the contents
function* boxes(buf, at = 0, end = buf.length) {
  while (at + 8 <= end) {
    const next = at + buf.readUInt32BE(at);
    if (next < at + 8 || next > end) return;
    yield { type: buf.toString('latin1', at + 4, at + 8), body: at + 8, end: next };
    at = next;
  }
}
const inside = (buf, parent, type) => [...boxes(buf, parent.body, parent.end)].filter((box) => box.type === type);

// The recorder's timestamps jitter: the sound ends up with half-millisecond gaps between pieces, which Safari can make audible, and
// frames are off by up to 5 ms. They get rewritten: the sound, continuous; the picture, to Android's beat.
// Each clock is told where a frame ends (in its track's units) and answers where it should end.
function audioClock(scale) {
  let at = null;
  return { start(raw) { if (at === null || Math.abs(raw - at) > scale / 10) at = raw; return at; }, next: () => (at += 1024) }; // one AAC frame is 1024 samples
}
function videoClock(scale) {
  const beat = scale / 60, delay = Math.round(VIDEO_DELAY * scale); // Android draws 60 per second
  let last = null, at = 0; // the first frame starts at 0, so both tracks begin together, and lasts as long as the picture is held back
  return {
    start(raw) { last ??= raw; return at; },
    next(raw) {
      const ideal = last + Math.max(1, Math.round((raw - last) / beat)) * beat;
      last = ideal + (raw - ideal) / 20; // slowly follows Android's clock
      return (at = Math.round(ideal) + delay);
    },
  };
}

// Collects what the recorder sends and hands it over in whole parts: first the header (seconds = 0), and then each piece, with how
// long it lasts and its times already evened out.
function mp4Parts(onPart) {
  const tracks = new Map(); // track number → { scale, video, clock }
  let pending = Buffer.alloc(0);
  function header(part, moov) {
    const field = (box) => part.readUInt32BE(box.body + (part[box.body] ? 20 : 12)); // after two dates, of 8 or 4 bytes
    for (const trak of inside(part, moov, 'trak')) {
      const [tkhd] = inside(part, trak, 'tkhd'), [mdia] = inside(part, trak, 'mdia');
      const [mdhd] = inside(part, mdia, 'mdhd'), [hdlr] = inside(part, mdia, 'hdlr');
      const scale = field(mdhd), video = part.toString('latin1', hdlr.body + 8, hdlr.body + 12) === 'vide';
      tracks.set(field(tkhd), { scale, video, clock: video ? videoClock(scale) : audioClock(scale) });
    }
  }
  function fragment(part, moof) {
    let seconds = 0;
    for (const traf of inside(part, moof, 'traf')) {
      const [tfhd] = inside(part, traf, 'tfhd'), [tfdt] = inside(part, traf, 'tfdt');
      const { scale, video, clock } = tracks.get(part.readUInt32BE(tfhd.body + 4)), long = part[tfdt.body] === 1, at = tfdt.body + 4;
      let raw = long ? Number(part.readBigUInt64BE(at)) : part.readUInt32BE(at);
      const start = clock.start(raw);
      let end = start;
      // each frame has its duration and size, after the data offset and the first frame's flags
      for (const run of inside(part, traf, 'trun')) {
        for (let i = run.end - 8 * part.readUInt32BE(run.body + 4); i < run.end; i += 8) {
          raw += part.readUInt32BE(i);
          const next = clock.next(raw);
          part.writeUInt32BE(next - end, i);
          end = next;
        }
      }
      if (long) part.writeBigUInt64BE(BigInt(start), at);
      else part.writeUInt32BE(start, at);
      if (video) seconds = (end - start) / scale;
    }
    return seconds;
  }
  return (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    let start = 0, moof = null;
    for (const box of boxes(pending)) {
      if (box.type === 'moof') moof = box;
      if (box.type === 'moov') header(pending, box);
      if (box.type !== 'moov' && box.type !== 'mdat') continue;
      const seconds = moof ? fragment(pending, moof) : 0;
      onPart(pending.subarray(start, box.end), seconds);
      start = box.end;
      moof = null;
    }
    pending = pending.subarray(start);
  };
}

// One person's video, in pieces of so many ms, each one a whole answer. A single answer that never ends does not get through a Cloudflare
// quick tunnel: it holds the data back until there is plenty of it, and with a still picture there never was.
// MediaSource (player.js) asks for init.mp4 and then for each piece before it exists: the answer waits, and leaves as soon as the recorder
// finishes it. HLS goes by the list of the latest ones; it is all that iPhones on iOS 17.0 or older can play live.
// Whoever leaves while waiting, or spends a while without asking for anything, counts as gone.
const KEPT = 16000, LISTED = 8; // ms of video that can still be asked for, and pieces on the HLS list
function pieceFeed(ms, onGone, idle = 12000) {
  const parts = new Map(); // number → { part, seconds }
  let header = null, next = 0, waiting = 0, timer = null, closed = false, more = Promise.withResolvers();
  const tell = () => { more.resolve(); more = Promise.withResolvers(); };
  return {
    write: mp4Parts((part, seconds) => {
      if (!seconds) header = part;
      else { parts.set(next++, { part, seconds }); parts.delete(next - 1 - Math.ceil(KEPT / ms)); }
      tell();
    }),
    async serve(res, name) {
      clearTimeout(timer);
      waiting++;
      res.on('close', () => {
        if (!res.headersSent) onGone();
        else if (!--waiting && !closed) timer = setTimeout(onGone, idle);
      });
      const number = Number(name.match(/^(\d+)\.m4s$/)?.[1]);
      // with fewer than three pieces on the list, Safari won't start
      const ready = () => (name === 'tv.m3u8' ? next >= 3 : name === 'init.mp4' ? header : !(number >= next && number < next + 10));
      while (!closed && !ready()) await more.promise;
      if (closed) return send(res, 410); // the TV stopped casting
      if (name === 'tv.m3u8') {
        const latest = [...parts].slice(-LISTED);
        const list = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:2', `#EXT-X-MEDIA-SEQUENCE:${latest[0][0]}`,
          '#EXT-X-INDEPENDENT-SEGMENTS', '#EXT-X-MAP:URI="init.mp4"', ...latest.flatMap(([n, p]) => [`#EXTINF:${p.seconds.toFixed(3)},`, `${n}.m4s`]), ''];
        res.writeHead(200, { ...BASE, 'Content-Type': 'application/vnd.apple.mpegurl' });
        return res.end(list.join('\n'));
      }
      const data = name === 'init.mp4' ? header : parts.get(number)?.part;
      if (!data) return send(res, 404);
      res.writeHead(200, { ...BASE, 'Content-Type': 'video/mp4', 'Content-Length': data.length, 'X-Piece': ms / 1000 });
      res.end(data);
    },
    close() { clearTimeout(timer); closed = true; tell(); },
  };
}

// ---- Direct (WebRTC) ----

// Only for devices on the PC's own network: from outside there is no way in without a server in between, and waiting for it to fail
// would hold up the picture.
const isLan = (ip = '') => /^(10|127)\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\.|^::1$|^f[cd]|^fe[89ab]/i.test(ip.replace(/^::ffff:/i, ''));

// The answer keeps only this PC's addresses on the network the request came from: the ones from virtual machines or WSL would send
// the other device down paths that lead nowhere. If none match (from this same PC), they all go.
function onlyThere(sdp, ip) {
  ip = ip.replace(/^::ffff:/i, '');
  const lines = sdp.split('\r\n'), candidate = (line) => line.startsWith('a=candidate:'), there = (line) => line.split(' ')[4] === ip;
  return lines.some((line) => candidate(line) && there(line)) ? lines.filter((line) => !candidate(line) || there(line)).join('\r\n') : sdp;
}

// Everyone watching a cast, each with a number and a recording of their own, so they start up to date. onViewer(id, options) asks
// to record for that number, with what changes in the recorder (or, when watching directly, options.direct with their offer);
// onLeave(id, left) reports that they left and how many are still there.
function createViewers({ onViewer, onLeave }) {
  const viewers = new Map(), feeds = new Map(); // number → { write, end }, and name → its pieces
  let next = 1;
  function add(write, end, options) {
    const id = next++;
    viewers.set(id, { write, end });
    onViewer(id, options);
    return id;
  }
  const leave = (id) => { if (viewers.delete(id)) onLeave(id, viewers.size); };
  // everything over a single connection, for the Chromecast. If it gets stuck it is cut off, rather than piling up video in memory.
  function stream(res, headers, write) {
    res.writeHead(200, { ...BASE, ...headers });
    res.flushHeaders(); // without waiting for the first piece
    const id = add((chunk) => { write(chunk); if (res.writableLength > 32e6) res.destroy(); }, () => res.end());
    res.on('close', () => leave(id));
  }
  return {
    stream,
    write: (id, chunk) => viewers.get(id)?.write(chunk),
    // What player.js asks for: "n/file". The page picks n, a new one each time it starts watching. Returns { id, stop } for someone who
    // just arrived. Only a header or a list starts a recording: a late request for a piece does not bring back a picture that is gone.
    serve(res, name) {
      const [, n, file] = name.match(/^(\w{1,32})\/([\w.]+)$/) ?? [];
      let feed = feeds.get(n);
      if (feed) return void feed.serve(res, file);
      const ms = file === 'init.mp4' ? PIECE : file === 'tv.m3u8' ? 1000 : 0;
      if (!ms) return void send(res, 404);
      const stop = () => { feeds.delete(n); feed.close(); leave(id); };
      feed = pieceFeed(ms, stop);
      feeds.set(n, feed);
      const id = add(feed.write, feed.close, recording(ms));
      feed.serve(res, file);
      return { id, stop };
    },
    // Direct: the page sends its offer and the TV window answers (it arrives through write). Returns { id, stop }; if that is not
    // possible, it answers with an error and the page carries on with the usual video.
    async direct(req, res) {
      if (!isLan(req.socket.remoteAddress)) return void send(res, 409, { error: 'Direct viewing only works on the home network.' });
      const { sdp } = await readJson(req, 65536);
      if (typeof sdp !== 'string' || !sdp.startsWith('v=0')) throw new Error('Invalid request.');
      let done = false, id = 0;
      const reply = (status, data) => { if (!done) { done = true; clearTimeout(late); send(res, status, data); } };
      const late = setTimeout(() => { reply(504, { error: 'The TV didn’t answer.' }); leave(id); }, 10000);
      id = add((answer) => reply(200, { sdp: onlyThere(String(answer), req.socket.localAddress ?? '') }), () => reply(410), { direct: sdp });
      return { id, stop: () => leave(id) };
    },
    // the window reports that someone who was watching directly left (they closed the page or the network dropped)
    gone: leave,
    // the video ends cleanly instead of being cut off: that tells the page the TV stopped casting, not that the network failed
    close() { for (const [id, { end }] of [...viewers]) { end(); leave(id); } },
  };
}

module.exports = { BASE, loadPage, send, readJson, VIDEO_DELAY, mp4Parts, pieceFeed, isLan, onlyThere, createViewers };
