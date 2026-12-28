// What tv.html and room.html have in common; both carry it inlined (loadPage, in browser.js). It runs on the device that is watching,
// which may be an old TV or phone: 2018 syntax only, no "?." or "??" (a test checks it).

const base = location.pathname.replace(/\/+$/, '');
const canceler = () => (self.AbortController ? new AbortController() : { abort() {} });
// limit: how long to wait for the answer (ms), because a dead connection says nothing
async function api(path, data, limit) {
  const cut = canceler(), late = limit && setTimeout(() => cut.abort(), limit);
  const post = data && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
  const res = await fetch(base + path, Object.assign({ signal: cut.signal }, post))
    .catch(() => { throw new Error(t('Can’t reach the TV.')); });
  const answer = res.status === 204 ? {} : await res.json().catch(() => ({}));
  clearTimeout(late);
  if (!res.ok) throw Object.assign(new Error(answer.error ? t(answer.error, answer) : t('The TV isn’t responding. It may have stopped casting.')), { status: res.status });
  return answer;
}

// Shows what the TV sends in a <video>, live and in any browser.
// - On the home network, directly (WebRTC), like a video call: a few tenths of a second behind the TV, with no cushion, and the browser
//   lines up the sound and the picture by itself. If it does not connect (another network, a firewall), it moves on to the options below
//   and does not try again on this page.
// - Almost all browsers put the video together in the page (MediaSource; on the iPhone, ManagedMediaSource since iOS 17.1) from pieces of a
//   third of a second.
// - Older iPhones only read HLS: the same video in longer pieces, about 5 seconds behind. It is also used if the one above did not work and the
//   browser has HLS.
// When it is not direct, it plays the way streaming services do: with a cushion of video already downloaded (cushion, in seconds) and
// always at the same speed, because Safari drops the sound whenever that changes. If the network fails and the cushion runs out, it builds
// a bigger one before going on: one pause is less annoying than a lot of stutter. After a minute without stalls it goes back to the
// starting one, and it jumps to live if it fell too far behind (LATE seconds over the cushion).
// onCut(error) reports that the picture cut out on its own; stop() does not call it. error.gone: the link no longer exists.
function livePlayer(v, cushion, onCut) {
  const TYPE = 'video/mp4; codecs="avc1.640029,mp4a.40.2"';
  let Source = [self.MediaSource, self.ManagedMediaSource].filter((S) => S && S.isTypeSupported(TYPE))[0];
  const hls = v.canPlayType('application/vnd.apple.mpegurl') !== '';
  let direct = Boolean(self.RTCPeerConnection);
  const FIRST = cushion;
  const LATE = 2.5;
  const AHEAD = 3; // pieces asked for before they exist, so that each one leaves the PC as soon as the recorder finishes it
  const BLIND = 25; // pieces in a row it receives without being able to show them before giving up
  const DIRECT_WAIT = 6000; // ms to connect directly and see the first frame; at home it takes less than a second
  let job = null, piece = 0.333, calm = 0;
  const counts = { stalls: 0, skips: 0 };
  // the first connection gets WebRTC ready in the browser and takes over a second: that happens before the tap
  if (direct) setTimeout(() => { try { new RTCPeerConnection().close(); } catch (error) { direct = false; } }, 0);

  const last = () => v.buffered.length - 1;
  const edge = () => (v.buffered.length ? v.buffered.end(last()) : 0);
  // what has arrived and is not on screen yet, in seconds (direct stores nothing)
  const ahead = () => (job && job.pc ? 0 : edge() - v.currentTime);
  // back to live: keeps only the cushion, without landing in a gap (what was skipped during a pause)
  function resync() {
    if (v.buffered.length) v.currentTime = Math.max(v.buffered.start(last()) + 0.01, edge() - piece - cushion);
  }
  // If it ran out of video (less than min is left), it does not go on with the first thing that arrives: it waits for the whole cushion
  function starved(min) {
    if (!job || !job.started || job.holding || v.paused || v.seeking || ahead() > min) return;
    if (!job.jumped) { counts.stalls++; cushion = Math.min(3, cushion * 1.6); calm = Date.now(); } // right after jumping to live, running short is normal
    job.jumped = false;
    job.holding = true;
  }
  v.addEventListener('waiting', () => starved(0.25));
  // The "Live" button in the iPhone and iPad player jumps to the last thing that arrived, where there is no cushion left and the picture gets
  // stuck: this catches up with the TV instead, with the starting cushion.
  v.addEventListener('seeking', () => {
    if (!job || job.pc || !job.started || v.currentTime < edge() - piece / 2) return;
    cushion = FIRST;
    resync();
  });

  // ---- Direct (WebRTC) ----
  const state = (pc) => pc.connectionState || pc.iceConnectionState; // older browsers lack the first one
  // waits for the browser to gather the addresses it can be reached at: at home that is almost instant
  const gathered = (pc) => new Promise((resolve) => {
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') resolve(); });
    if (pc.iceGatheringState === 'complete') resolve();
    setTimeout(resolve, 2000);
  });
  const lost = () => new Error(t('Lost the connection to the TV.'));
  // Resolves when the first frame arrives. The page sends its offer and the TV answers with its own.
  async function connect(mine, url) {
    const pc = mine.pc = new RTCPeerConnection();
    // this is how the TV says it stopped casting, and how each side learns right away that the other one left
    const channel = pc.createDataChannel('tv');
    channel.onmessage = (e) => { if (e.data === 'end') cut(mine, Object.assign(new Error(t('The TV stopped casting.')), { gone: true })); };
    channel.onclose = () => { if (mine.live) cut(mine, lost()); };
    const video = pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });
    // H.264 first: the TV compresses it with half the processor VP8 takes, and the iPhone and iPad show it with their own chip
    try {
      const codecs = RTCRtpReceiver.getCapabilities('video').codecs;
      const h264 = codecs.filter((c) => /h264/i.test(c.mimeType) && /packetization-mode=1/.test(c.sdpFmtpLine));
      if (h264.length) video.setCodecPreferences(h264.concat(codecs.filter((c) => h264.indexOf(c) < 0)));
    } catch (error) { /* the browser's order stays */ }
    // The TV sends both tracks together, and giving the video the TV's own stream is what Safari understands best. The picture is known to be
    // arriving even if the browser does not allow autoplay (unmute): then it asks for a tap, but the connection already works.
    pc.ontrack = (e) => {
      if (e.track.kind === 'video') e.track.onunmute = () => { mine.flowing = true; };
      if (!e.streams[0]) mine.stream.addTrack(e.track);
      else if (v.srcObject !== e.streams[0]) { v.srcObject = e.streams[0]; v.play().catch(() => {}); }
    };
    const watchState = () => {
      const now = state(pc);
      if (!mine.live) return;
      if (now === 'failed' || now === 'closed') cut(mine, lost());
      // a Wi-Fi hiccup fixes itself; if it stays down, it is requested again
      if (now === 'disconnected') setTimeout(() => { if (state(pc) === 'disconnected') cut(mine, lost()); }, 3000);
    };
    pc.addEventListener('connectionstatechange', watchState);
    pc.addEventListener('iceconnectionstatechange', watchState);
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    const res = await fetch(url + '.rtc', { method: 'POST', credentials: 'same-origin', signal: mine.cut.signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sdp: pc.localDescription.sdp }) });
    if (!res.ok) throw new Error('The TV doesn’t offer a direct connection.');
    await pc.setRemoteDescription({ type: 'answer', sdp: (await res.json()).sdp });
    await new Promise((resolve, reject) => {
      const check = setInterval(() => {
        if (v.readyState >= 2 || (mine.flowing && state(pc) === 'connected')) resolve();
        else if (job !== mine || state(pc) === 'failed' || state(pc) === 'closed') reject(lost());
        else return;
        clearInterval(check);
      }, 100);
    });
  }
  // how it is arriving, for the PC's log: frames, hiccups, and how long the browser waits before showing
  function measure(mine) {
    mine.pc.getStats().then((report) => {
      const s = {}, codecs = {};
      report.forEach((r) => { if (r.type === 'codec') codecs[r.id] = r.mimeType; });
      report.forEach((r) => {
        const kind = r.kind || r.mediaType;
        if (r.type === 'inbound-rtp' && kind === 'video') {
          Object.assign(s, { codec: String(codecs[r.codecId]).replace('video/', ''), frames: r.framesDecoded, dropped: r.framesDropped,
            freezes: r.freezeCount, packets_lost: r.packetsLost, wait_ms: Math.round(1000 * r.jitterBufferDelay / r.jitterBufferEmittedCount),
            height: r.frameHeight, fps: r.framesPerSecond });
        }
        if (r.type === 'inbound-rtp' && kind === 'audio') {
          Object.assign(s, { audio_concealed_ms: Math.round(r.concealedSamples / 48), audio_gaps: r.concealmentEvents,
            audio_wait_ms: Math.round(1000 * r.jitterBufferDelay / r.jitterBufferEmittedCount) });
        }
        if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') s.round_trip_ms = Math.round(1000 * r.currentRoundTripTime);
      });
      mine.stats = s;
    }, () => {});
  }
  const replaced = () => Object.assign(new Error('Another picture replaced it.'), { name: 'AbortError' });

  // Frames per second on screen here; the page calls it a few times a second. null while there is not enough to tell, if the browser does
  // not count them, and with a still picture: the TV repeats it 10 times a second (keepAlive, in screen.js), and that would look like a bad
  // connection.
  let shown = [], from = 0; // [when, frames shown so far], the last 3 seconds; and when to start counting
  function fps() {
    let rate;
    if (job && job.live) rate = job.stats.fps; // direct: Firefox only counts them in the connection
    else {
      const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : {}, now = performance.now(), frames = q.totalVideoFrames - q.droppedVideoFrames;
      // It starts over after loading or a pause, which are not a slow picture, and with a new picture, because the browser counts it from
      // zero. The first second does not count: the browser had some frames ready, and it would seem to start slowly.
      if (v.readyState < 3 || v.paused || (shown.length && !(frames >= shown[shown.length - 1][1]))) { shown = []; from = now + 1000; }
      if (now < from) return null;
      shown.push([now, frames]);
      while (now - shown[0][0] > 3000) shown.shift();
      const time = now - shown[0][0];
      if (q.totalVideoFrames && time >= 1000) rate = 1000 * (frames - shown[0][1]) / time; // a total of 0 means it does not count them
    }
    return rate >= 0 && Math.abs(rate - 10) > 1 ? Math.round(rate) : null;
  }

  const unreadable = () => Object.assign(new Error(t('This browser couldn’t read the video.')), { unreadable: true });
  async function feed(mine, url) {
    const source = new Source(), coming = [], waiting = [];
    let next = 0;
    const opened = new Promise((resolve, reject) => {
      source.addEventListener('sourceopen', resolve, { once: true });
      setTimeout(() => reject(unreadable()), 8000);
    });
    opened.catch(() => {}); // if the TV fails to answer first, that is the error that counts
    v.disableRemotePlayback = true; // without this, Safari does not open ManagedMediaSource
    const address = URL.createObjectURL(source);
    v.src = address;
    const get = (name) => fetch(`${url}/${name}`, { signal: mine.cut.signal, credentials: 'same-origin' }).then((answer) => {
      piece = Number(answer.headers.get('X-Piece')) || piece;
      if (answer.ok) return answer.arrayBuffer();
      if (answer.status === 410) throw Object.assign(new Error(t('The TV stopped casting.')), { gone: true });
      throw next ? lost() : Object.assign(new Error(t('The TV is no longer casting with this link.')), { gone: true });
    });
    const header = await get('init.mp4');
    await opened;
    URL.revokeObjectURL(address);
    const buffer = source.addSourceBuffer(TYPE);
    source.duration = Infinity;
    const change = (action) => new Promise((resolve, reject) => {
      buffer.onupdateend = resolve;
      buffer.onerror = () => reject(unreadable());
      action();
    });
    await change(() => buffer.appendBuffer(header));
    calm = Date.now();
    for (;;) {
      while (coming.length < AHEAD) {
        coming.push(get(`${next++}.m4s`));
        coming[coming.length - 1].catch(() => {}); // it is dealt with when its turn comes
      }
      const late = setTimeout(() => cut(mine, lost()), 10000); // a dead connection says nothing
      try { waiting.push(await coming.shift()); } finally { clearTimeout(late); }
      if (job !== mine) return;
      starved(0.03); // in case the browser did not say so
      // builds the cushion: the pieces that fill it, plus the one used up while the next arrives
      if (mine.holding && waiting.length < Math.ceil(cushion / piece) + 1) continue;
      mine.holding = false;
      while (waiting.length) {
        const part = waiting.shift();
        // while paused it does not pile up video without limit: it skips it, and catches up when it resumes
        if (v.paused && mine.started && ahead() > 5) continue;
        await change(() => buffer.appendBuffer(part));
        if (job !== mine) return;
        if (!waiting.length) {
          const gap = v.readyState < 3 && v.currentTime < v.buffered.start(last()); // it landed in one
          if (mine.started && !v.paused && (gap || ahead() - piece > cushion + LATE)) { counts.skips++; mine.jumped = true; resync(); }
          mine.started = mine.started || v.buffered.length > 0;
          // what fell behind after a stall is made up by the jump to live, once the cushion is back to the starting one
          if (cushion > FIRST && Date.now() - calm > 60000) { cushion = Math.max(FIRST, cushion / 1.6); calm = Date.now(); }
        }
        mine.blind = v.readyState < 3 && !v.paused ? mine.blind + 1 : 0;
        if (mine.blind > BLIND) throw unreadable();
        if (v.buffered.length && v.currentTime - v.buffered.start(0) > 30) await change(() => buffer.remove(0, v.currentTime - 10));
      }
    }
  }
  // the usual: MP4 put together in the page or, if that is not possible, HLS
  function fallback(mine, url) {
    if (Source) feed(mine, url).catch((error) => cut(mine, error));
    else if (hls) v.src = url + '/tv.m3u8';
    else {
      job = null;
      return Promise.reject(new Error(t('This browser is too old to show the picture. Update it or use another one.')));
    }
    return v.play();
  }

  function stop() {
    if (!job) return;
    job.cut.abort();
    if (job.pc) { clearInterval(job.measuring); job.pc.close(); }
    job = null;
    v.srcObject = null;
    v.removeAttribute('src');
    v.load();
  }
  function cut(mine, error) {
    if (job !== mine) return;
    stop();
    if (error.unreadable && hls) Source = null; // the next try, with HLS
    onCut(error.name === 'TypeError' ? new Error(t('Lost the connection to the TV.')) : error);
  }
  v.addEventListener('error', () => { if (job && !job.pc && v.error) cut(job, Source ? unreadable() : new Error(t('The picture cut out.'))); });
  // when the page closes, the TV learns right away and, if no one else is watching, the sound goes back to the PC
  self.addEventListener('pagehide', stop);

  return {
    // url: the video's path, without an extension. It has to be called inside a tap or click to start with sound
    start(url) {
      stop();
      const mine = job = { cut: canceler(), started: false, holding: true, jumped: false, blind: 0 };
      if (!direct) return fallback(mine, url);
      // the video is set up here, inside the tap, so it can have sound later: the tracks arrive once it connects
      mine.stream = new MediaStream();
      v.srcObject = mine.stream;
      v.play().catch(() => {});
      const late = new Promise((resolve, reject) => setTimeout(() => reject(lost()), DIRECT_WAIT));
      return Promise.race([connect(mine, url), late]).then(() => {
        if (job !== mine) throw replaced();
        mine.live = true;
        mine.stats = {};
        mine.measuring = setInterval(() => measure(mine), 1000);
        return v.play();
      }, (error) => {
        if (job !== mine) throw error.name === 'AbortError' ? error : replaced();
        // this network or this browser does not allow it: from now on, the usual
        direct = false;
        if (mine.pc) mine.pc.close();
        mine.pc = null;
        v.srcObject = null;
        return fallback(mine, url);
      });
    },
    stop, resync, ahead, fps,
    on: () => Boolean(job),
    direct: () => Boolean(job && job.live),
    // how it is going: for the PC's log
    health() {
      if (job && job.pc) return Object.assign({ format: 'direct' }, job.stats);
      const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : {};
      return Object.assign({ cushion: +cushion.toFixed(2), ready: +ahead().toFixed(2), format: Source ? 'mp4' : 'hls', frames: q.totalVideoFrames, dropped: q.droppedVideoFrames }, counts);
    },
    exact: () => Boolean(Source) && !(job && job.pc), // with HLS there is no telling how far behind it is, and direct is almost up to date
  };
}
