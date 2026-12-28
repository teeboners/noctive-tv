// What the app in front is playing, and the way to pause it and move along it. android/Playback.java does its part inside Android: it says
// what changes and takes the orders. Apps that report to Android's media controls take exact orders and say what minute they are at. The
// rest only understand keys, and each one its own: the playback keys, or just the ones on a remote. What works is found out by trying.
const CODE = '/data/local/tmp/noctivetv-playback.apk';
const SOUND_ON = 2, SESSION_PAUSED = 2; // what Android calls a player that is sounding, and a session that is paused
const SEEK = 256, NEXT = 32, PREVIOUS = 16; // PlaybackState.ACTION_…
const ARROW_FOR = { 89: 21, 90: 22 }; // rewind and fast forward, for an app that only knows the remote's arrows

// What there is to control, or null. held: the screen that was paused from here, because some apps let go of the sound while paused
function playbackOf({ screen, home, sound, session, at, length = 0, speed = 0, title = '', actions = 0 }, held) {
  if (home || !(session || sound || (screen && screen === held))) return null;
  const can = (action) => Boolean(actions & action);
  return { playing: sound === SOUND_ON || Boolean(session && session !== SESSION_PAUSED), title, at, length, speed,
    seek: can(SEEK) && at >= 0, next: can(NEXT), previous: can(PREVIOUS) };
}

// opts: { adb, adbSpawn, apk }; isOn: whether Android is on; onFront(news, before): another screen is in front; onPlaying(what there is to
// control, or null); onAppsChanged: an app was installed, updated, or removed; wait: how long an app has to react to a key
function createPlayback({ adb, adbSpawn, apk, isOn, onFront, onPlaying, onAppsChanged, wait = 1000 }) {
  let proc = null, starting = null, news = {}, now = null, heard = 0, held = '', turn = 0, settle = () => {}, check;
  const works = new Map(); // app → the way to pause it that worked last time
  const arrows = new Set(); // apps that ignore rewind and fast forward
  const send = (order) => proc?.stdin.write(`${order}\n`);

  function start() { return (starting ??= open().catch(() => { starting = null; })); }
  async function open() {
    await adb(['push', apk, CODE]);
    let rest = '', worked = false;
    proc = adbSpawn(['shell', `CLASSPATH=${CODE}`, 'app_process', '/', 'noctivetv.nokeyboard.Playback']);
    proc.stdin.on('error', () => {}); // Android shut down just as an order was on its way
    proc.stderr.resume(); // nobody reads it, and once full it would stop everything
    proc.stdout.setEncoding('utf8').on('data', (text) => {
      const lines = (rest + text).split('\n');
      rest = lines.pop();
      for (const line of lines) if (line.startsWith('{')) { worked = true; hear(JSON.parse(line)); }
    });
    proc.once('exit', () => {
      proc = starting = now = null;
      news = {};
      onPlaying(null);
      if (worked) setTimeout(async () => { if (await isOn()) start(); }, 2 * wait); // Android is still there: only this part went down
    });
  }

  function hear(said) {
    if (said.apps) return onAppsChanged();
    if (said.ignored) {
      settle(false);
      const arrow = now && ARROW_FOR[said.ignored];
      if (arrow) { arrows.add(news.app); send(`key ${arrow}`); }
      return;
    }
    const before = news, was = now?.playing;
    news = said;
    heard = Date.now();
    if (news.screen !== held) held = '';
    now = playbackOf(news, held);
    if (now?.playing !== was) settle(true);
    if (now?.playing && !was) held = '';
    if (news.screen !== before.screen) onFront(news, before);
    onPlaying(now);
  }

  // true as soon as the app starts or stops playing; false if it ignores the key or nothing happens
  const reaction = () => new Promise((resolve) => { settle = resolve; setTimeout(resolve, wait, false); });
  async function toggle() {
    if (!now) return send('key 85');
    const mine = ++turn, { app, session } = news, { playing } = now, known = works.get(app);
    const ways = { ...(session && { session: playing ? 'pause' : 'play' }), key: 'key 85', ok: 'key 23' };
    if (playing && !session) held = news.screen;
    // with a way that already worked, no others: if the app is just slow, OK could press something else
    for (const name of ways[known] ? [known] : Object.keys(ways)) {
      const reacts = reaction();
      send(ways[name]);
      const done = await reacts;
      if (mine !== turn || news.app !== app) return;
      if (done) return works.set(app, name);
    }
    works.delete(app); // the next time, all of them again
  }
  function seek(to) {
    if (!now?.seek || !Number.isSafeInteger(Math.round(to))) return;
    now.at = Math.round(Math.min(Math.max(to, 0), now.length || Infinity));
    heard = Date.now();
    send(`seek ${now.at}`);
    onPlaying(now); // without waiting for the app: pressing several times in a row adds up
    clearTimeout(check);
    check = setTimeout(send, 1.5 * wait, 'say'); // in case the app went somewhere else, or nowhere
  }
  function skip(seconds, key) {
    if (now?.seek) return seek(now.at + (Date.now() - heard) * now.speed + seconds * 1000);
    send(`key ${now && arrows.has(news.app) ? ARROW_FOR[key] : key}`);
  }
  const set = (playing) => { if (now && now.playing !== playing) return toggle(); };
  const PRESS = {
    85: toggle, 126: () => set(true), 127: () => set(false), 86: () => set(false),
    87: () => send(now?.next ? 'next' : 'key 87'), 88: () => send(now?.previous ? 'previous' : 'key 88'),
    89: () => skip(-10, 89), 90: () => skip(10, 90),
  };
  // again: the key is being held down, which only means something for rewind and fast forward
  const press = (code, again) => { if (!again || ARROW_FOR[code]) return PRESS[code](); };
  return { start, front: () => news, seek, takes: (code) => Object.hasOwn(PRESS, code), press };
}

module.exports = { playbackOf, createPlayback };
