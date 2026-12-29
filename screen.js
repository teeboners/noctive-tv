// What runs in the window (preload.js uses it): draws Android's picture and records it live for casting.
// The emulator leaves each frame uncompressed (RGBA) in a memory-mapped file and announces it over gRPC. Before, Android compressed
// it to H.264 in software for scrcpy: that took a whole core (245% CPU instead of 120%) and lost quality.
const http2 = require('node:http2');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { num, bytes, parse } = require('./proto');

// gRPC: each message is preceded by a 0 (uncompressed) and its length in 4 bytes
function grpcFrame(msg) {
  const head = Buffer.alloc(5);
  head.writeUInt32BE(msg.length, 1);
  return Buffer.concat([head, msg]);
}
// if several notices arrived together, only the last one matters: the earlier frame has already been overwritten in the file
function grpcReader(onLast) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    let last = null;
    while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32BE(1)) {
      const end = 5 + buf.readUInt32BE(1);
      last = buf.subarray(5, end);
      buf = buf.subarray(end);
    }
    if (last) onLast(last);
  };
}

// Asks for the frames in RGBA through shared memory (ImageFormat: format 1, dimensions in 3 and 4, MMAP transport in 6).
// The dimensions are required: without them the emulator announces the frames but does not write them.
const imageRequest = ({ file, height }) => Buffer.concat([
  num(1, 1), num(3, height * 16 / 9), num(4, height),
  bytes(6, Buffer.concat([num(1, 1), bytes(2, `file:///${file.replace(/\\/g, '/')}`)])),
]);

// conn: { port, token, file, height }. Returns the function that stops it; onEnd reports if it stopped on its own.
let turn = 0;
function openImage({ port, token, file: base, height }, onFrame, onEnd) {
  // after stopping, the emulator deletes its file a few milliseconds later: two names that take turns keep it from deleting the next connection's
  const file = `${base}.${turn ^= 1}`, width = height * 16 / 9, size = width * height * 4;
  fs.writeFileSync(file, Buffer.alloc(size));
  let fd = fs.openSync(file, 'r'), id = fs.fstatSync(fd, { bigint: true }).ino;
  // The first frame lands in this file. Right after it, the emulator puts another one with the same name in its place, still empty, and
  // keeps writing there: from the second frame on this has to switch to that one, or the picture freezes. Not before, or a still screen,
  // which only sends one frame, would not show.
  function follow() {
    const now = fs.statSync(file, { bigint: true, throwIfNoEntry: false })?.ino;
    if (!now || now === id) return;
    const old = fd;
    fd = fs.openSync(file, 'r');
    id = now;
    fs.closeSync(old);
  }
  const client = http2.connect(`http://127.0.0.1:${port}`);
  const pixels = new Uint8ClampedArray(size), image = new ImageData(pixels, width, height);
  let stopped = false, first = true;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    client.destroy();
    fs.closeSync(fd);
  };
  const end = (why) => { if (!stopped) { stop(); onEnd(why || 'Android stopped sending the picture'); } };
  client.on('error', (e) => end(e.message)).on('close', () => end());
  const stream = client.request({
    ':method': 'POST', ':path': '/android.emulation.control.EmulatorController/streamScreenshot',
    'content-type': 'application/grpc', te: 'trailers', authorization: `Bearer ${token}`,
  });
  const status = (h) => { if (h['grpc-status'] > 0) end(h['grpc-message']); };
  stream.on('response', status).on('trailers', status).on('error', (e) => end(e.message)).on('close', () => end());
  stream.on('data', grpcReader((msg) => {
    const { 3: w, 4: h } = parse(parse(msg)[1] ?? Buffer.alloc(0));
    if (stopped || w !== width || h !== height) return; // no dimensions: Android's screen is off
    try { if (!first) follow(); } catch { return; } // it was being replaced right then: another frame is on its way
    first = false;
    fs.readSync(fd, pixels, 0, size, 0);
    onFrame(image);
  }));
  stream.end(grpcFrame(imageRequest({ file, height })));
  return stop;
}

// H.264 up to 1080p30 (level 4.1): every Chromecast plays it, even the first ones. Browsers ask for MP4 (browser.js).
const CAST_TYPE = 'video/x-matroska;codecs=avc1.640029,opus';

// Raw sound from Android, turned into a track to record. sound.js evens it out.
function audioTrack() {
  // no output of its own: it does not depend on the PC's sound device, which can change or drop out halfway through
  const ctx = new AudioContext({ sampleRate: 48000, sinkId: { type: 'none' } });
  const out = ctx.createMediaStreamDestination();
  // Background silence: the recorder delivers nothing (not even the picture) until it has sound, and Android takes a while to send it, or
  // may never send it if its capture fails.
  const silence = new ConstantSourceNode(ctx, { offset: 0 });
  silence.connect(out);
  silence.start();
  let port = null;
  ctx.audioWorklet.addModule(pathToFileURL(path.join(__dirname, 'sound.js')).href).then(() => {
    const node = new AudioWorkletNode(ctx, 'regulator', { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(out);
    port = node.port;
  }).catch((error) => console.error('Casting without sound:', error));
  return {
    tracks: out.stream.getAudioTracks(),
    push(pcm) {
      const copy = new Uint8Array(pcm).buffer; // in memory of its own, to hand it over without copying it again
      port?.postMessage(copy, [copy]);
    },
    close: () => ctx.close(),
  };
}

// The picture for a recording: each frame goes in at the moment Android delivers it. canvas.captureStream takes them on its own clock,
// which does not match Android's: 15 ms and 50 ms frames came out mixed together and it looked choppy. Android draws up to 60 per
// second: if an app uses them all, every other one is taken, because at 60 the recorder uses twice the bandwidth. A watch party can ask
// for all of them (fps: 60).
const gapFor = (fps) => (fps === 60 ? 0 : 25); // ms between one frame and the next
function videoTrack(fps) {
  const track = new MediaStreamTrackGenerator({ kind: 'video' }), writer = track.writable.getWriter();
  const gap = gapFor(fps);
  let last = -Infinity;
  return {
    track,
    push(frame, now) {
      if (now - last < gap) return;
      last = now;
      writer.write(frame.clone()).catch(() => {}); // already closed
    },
  };
}

// ---- Direct (WebRTC) ----
// On the home network, each device gets the picture and the sound as in a video call, and its browser lines them up by the time they left
// here. The sound runs late (the time it takes to leave Android, its margin in sound.js, and what the browser stores to avoid breaks),
// so the picture is sent DIRECT_DELAY ms late to match. Measured with a flash and a beep on a test Android, same as the MP4
// (VIDEO_DELAY, in browser.js).
const DIRECT_DELAY = 320;
const DIRECT_BITRATE = 8e6; // there is bandwidth to spare at home: as sharp as the recorder's
const DIRECT_START = 4000; // kb/s to start with; if the Wi-Fi can't keep up, it drops by itself

// The picture for everyone watching directly. Each frame leaves with the time it came in, so the match does not depend on how the
// browser reads Android's.
function directVideo(fps) {
  const track = new MediaStreamTrackGenerator({ kind: 'video' }), writer = track.writable.getWriter();
  track.contentHint = 'motion'; // movies: when bandwidth or processor run short, better to lose sharpness than frames
  const gap = gapFor(fps);
  let last = -Infinity;
  return {
    track,
    push(frame, now) {
      if (now - last < gap) return;
      last = now;
      const copy = frame.clone();
      setTimeout(() => {
        const out = new VideoFrame(copy, { timestamp: Math.round(performance.now() * 1000) });
        copy.close();
        writer.write(out).catch(() => out.close()); // already closed
      }, DIRECT_DELAY);
    },
  };
}

// Added to the other browser's offer, which is what this one reads to decide what to send: the sound in stereo and at music quality, and
// the picture sharp from the first second (otherwise it starts at 320x180 and takes half a minute to sharpen).
function tune(sdp) {
  const add = (pattern, params) => {
    for (const [line, type] of sdp.matchAll(new RegExp(`a=rtpmap:(\\d+) ${pattern}.*`, 'gi'))) {
      const fmtp = new RegExp(`a=fmtp:${type} .*`);
      sdp = fmtp.test(sdp) ? sdp.replace(fmtp, (old) => `${old};${params}`) : sdp.replace(line, `${line}\r\na=fmtp:${type} ${params}`);
    }
  };
  add('opus/48000', 'stereo=1;sprop-stereo=1;maxaveragebitrate=128000');
  add('(H264|VP8|VP9|AV1)/90000', `x-google-start-bitrate=${DIRECT_START}`);
  return sdp;
}
async function sharp(pc) {
  for (const sender of pc.getSenders()) {
    const p = sender.getParameters();
    if (sender.track?.kind !== 'video' || !p.encodings?.length) continue;
    p.encodings[0].maxBitrate = DIRECT_BITRATE;
    p.degradationPreference = 'maintain-framerate';
    await sender.setParameters(p).catch(() => {});
  }
}
// with no servers in between there are only local network addresses, and they gather right away
const gathered = (pc) => new Promise((resolve) => {
  pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') resolve(); });
  if (pc.iceGatheringState === 'complete') resolve();
  setTimeout(resolve, 2000);
});

// Connects it all to the main process: showing or hiding Android, and a live recording or a direct connection for each device
// watching.
function attachScreen(ipc, getCanvas) {
  let conn = null, stopImage = null, visible = false, minimized = false, last = null, lastAt = 0, audio = null, repaint = null, direct = null;
  let waiting = []; // recordings waiting for the first frame
  const recorders = new Map(); // number → { rec, video }
  const peers = new Map(); // number → { pc, channel }, the ones watching directly

  function paint(image) {
    const canvas = getCanvas();
    if (canvas.width !== image.width || canvas.height !== image.height) { canvas.width = image.width; canvas.height = image.height; }
    canvas.getContext('2d', { alpha: false }).putImageData(image, 0, 0);
  }
  // the frame is copied only once, however many are watching
  function record(image) {
    lastAt = performance.now();
    if (!recorders.size && !direct) return;
    const frame = new VideoFrame(image.data.buffer, { format: 'RGBX', codedWidth: image.width, codedHeight: image.height, timestamp: Math.round(lastAt * 1000) });
    for (const { rec, video } of recorders.values()) if (rec.state === 'recording') video.push(frame, lastAt);
    direct?.push(frame, lastAt);
    frame.close();
  }
  // when the screen is still, Android sends no frames and the other device would sit there loading: the last one is repeated
  const keepAlive = () => { repaint ??= setInterval(() => { if (last && performance.now() - lastAt >= 95) record(last); }, 50); };
  function draw(image) {
    if (visible && !minimized) paint(image);
    last = image;
    const ready = waiting;
    waiting = [];
    ready.forEach((begin) => begin());
    record(image);
  }
  // the picture comes in as long as someone is watching, here or on another device: minimized, it would take up to a core for nothing
  function sync() {
    const wanted = visible && !minimized || recorders.size > 0 || peers.size > 0;
    if (wanted && !stopImage && conn) stopImage = openImage(conn, draw, (why) => { stopImage = null; ipc.send('android:lost', why); });
    if (!wanted && stopImage) { stopImage(); stopImage = null; last = null; }
  }

  ipc.on('android:show', (_e, c) => { conn = c; visible = true; sync(); if (last) paint(last); });
  ipc.on('minimized', (_e, on) => { minimized = on; sync(); if (visible && last) paint(last); });
  ipc.on('android:hide', () => {
    visible = false;
    sync();
    const canvas = getCanvas();
    canvas.width = canvas.width; // so the next app does not open on this one's last frame
  });

  // Direct: one connection per device. offer is what its browser asked for; the answer goes back to the main process.
  async function startPeer(id, offer, fps) {
    audio ??= audioTrack();
    direct ??= directVideo(fps);
    const pc = new RTCPeerConnection(), peer = { pc, channel: null };
    peers.set(id, peer);
    sync();
    keepAlive();
    const gone = () => { if (peers.get(id) === peer) ipc.send('cast:gone', id); };
    const stream = new MediaStream([direct.track, ...audio.tracks]); // together: that is how the other browser lines them up
    for (const track of stream.getTracks()) pc.addTrack(track, stream);
    pc.ondatachannel = ({ channel }) => { peer.channel = channel; channel.onclose = gone; };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') gone();
      // a Wi-Fi hiccup fixes itself; if it does not come back, they left (turned off, or their Wi-Fi dropped). The page reconnects by itself.
      if (pc.connectionState === 'disconnected') setTimeout(() => { if (pc.connectionState === 'disconnected') gone(); }, 2000);
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: tune(offer) });
      await pc.setLocalDescription();
      await sharp(pc);
      await gathered(pc);
      if (peers.get(id) === peer) ipc.send('cast:answer', id, pc.localDescription.sdp);
    } catch (error) {
      console.error('Could not connect directly:', error);
      gone();
    }
  }

  // options: what changes in the recorder for this device (the format and how often a full frame goes out; at a watch party, the bitrate
  // and the frames per second too). With options.direct, the device watches directly.
  ipc.on('cast:viewer', (_e, id, c, options) => {
    conn = c;
    if (options?.direct) return void startPeer(id, options.direct, options.fps);
    audio ??= audioTrack();
    const video = videoTrack(options?.fps);
    const rec = new MediaRecorder(new MediaStream([video.track, ...audio.tracks]),
      { mimeType: CAST_TYPE, videoBitsPerSecond: 8e6, audioBitsPerSecond: 160e3, ...options });
    let queue = Promise.resolve(); // in order: each chunk is read separately
    rec.ondataavailable = (e) => { queue = queue.then(async () => ipc.send('cast:chunk', id, new Uint8Array(await e.data.arrayBuffer()))); };
    recorders.set(id, { rec, video });
    sync();
    // Starts with a frame at hand: in the MP4 the picture and the sound both start at 0, and if the first one took a while they would be off.
    const begin = () => {
      if (recorders.get(id)?.rec !== rec) return; // left before it started
      // Second 0 of this picture, in the PC's time: the watch party uses it to work out how far behind each person is. It is taken when the
      // recording is requested and not in "start", which Chromium only fires with the first chunk already compressed.
      const startedAt = Date.now();
      rec.start(100);
      ipc.send('cast:started', id, startedAt);
    };
    if (last) { begin(); record(last); } else waiting.push(begin);
    keepAlive();
  });
  // The first direct connection gets WebRTC ready and freezes the window for about 0.7 s: that happens when casting starts, not when the
  // other device is already waiting.
  let warm = false;
  ipc.on('cast:state', (_e, state) => { if (state && !warm) { warm = true; new RTCPeerConnection().close(); } });

  ipc.on('cast:viewer-left', (_e, id) => {
    const peer = peers.get(id), { rec, video } = recorders.get(id) ?? {};
    if (!peer && !rec) return;
    if (peer) {
      peers.delete(id);
      // if it was the TV that stopped casting, the page learns right away and does not keep retrying (if their network dropped, it does not:
      // the page reconnects)
      if (peer.channel?.readyState === 'open' && peer.pc.connectionState === 'connected') peer.channel.send('end');
      setTimeout(() => peer.pc.close(), 300);
      if (!peers.size) { direct.track.stop(); direct = null; }
    } else {
      recorders.delete(id);
      if (rec.state !== 'inactive') rec.stop();
      video.track.stop();
    }
    if (!recorders.size && !peers.size) {
      clearInterval(repaint);
      repaint = null;
      audio.close();
      audio = null;
    }
    sync();
  });
  ipc.on('cast:audio', (_e, pcm) => audio?.push(pcm));
}

module.exports = { grpcFrame, grpcReader, imageRequest, openImage, videoTrack, tune, attachScreen };
