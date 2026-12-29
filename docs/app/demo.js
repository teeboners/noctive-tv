// The website runs the app's own page: index.html and what it loads are copied from the app (see website.test.js). This file stands in
// for everything behind that page: it has a few sample apps, and one movie that really plays. The rest says that it needs the PC.
(() => {
  const spanish = location.search === '?es', say = (text, translation) => (spanish ? translation : text);
  const MOVIES = 'example.movies', LENGTH = 5400000; // a movie of an hour and a half, made of the same few seconds
  const on = {}; // what the page listens to: on.Playing(…) is what window.tv.onPlaying gets
  const film = Object.assign(document.createElement('video'), { src: '../movie.mp4', poster: '../img/movie.webp', muted: true, loop: true, playsInline: true, preload: 'none' });
  film.style.cssText = 'position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none';
  let playing = false, position = 0, since = 0;

  const now = () => (playing ? (position + performance.now() - since) % LENGTH : position);
  function play(go, at = now()) {
    position = Math.max(0, Math.min(LENGTH, at));
    since = performance.now();
    playing = go;
    film.currentTime = (position / 1000) % 5;
    if (go) film.play().catch(() => {}); else film.pause();
    on.Playing({ playing, seek: true, title: say('The Llama That Came Back From Space', 'La llama que volvió del espacio'), at: position, length: LENGTH, speed: playing ? 1 : 0 });
  }
  function leave() { play(false); on.Playing(null); on.AndroidHide(); }
  const press = { 4: leave, 85: () => play(!playing), 86: leave, 89: () => play(playing, now() - 10000), 90: () => play(playing, now() + 10000), 126: () => play(true), 127: () => play(false) };

  const needsPC = async () => { setTimeout(() => on.Toast(say('This part only works in the app on your PC.', 'Esta parte solo funciona en la app, en tu PC.'))); return null; };
  const known = {
    language: say('en', 'es'), texts: {}, version: '1.1.1', setupMissing: async () => null, findUpdate: async () => null, startAndroid: async () => {}, restartAndroid: async () => {}, setHardware: async () => {}, boost: async () => {}, listDownloads: async () => [],
    apps: async () => [['com.google.android.youtube.tv', 'YouTube'], ['com.google.android.youtube.tvmusic', 'YouTube Music'], ['com.spotify.tv.android', 'Spotify'], ['tv.twitch.android.app', 'Twitch'], ['com.kick.mobile', 'Kick'],
      [MOVIES, say('Llama TV', 'Cine Llama')]].map(([pkg, label]) => ({ pkg, label, img: 'llama.webp', version: '1.0' })),
    savedApps: () => known.apps(),
    hardware: async () => ({ pc: { ram: 16384, threads: 12 }, options: { ram: [2048, 4096, 6144], cores: [2, 4, 6], gpu: ['host', 'software'], height: [720, 1080] },
      recommended: { ram: 4096, cores: 4, gpu: 'host', height: 1080 }, current: { ram: 4096, cores: 4, gpu: 'host', height: 1080 } }),
    castDevices: async () => [say('Living room TV', 'Tele del living'), say('Bedroom Chromecast', 'Chromecast del dormitorio')].map((name) => ({ name })),
    async launch(pkg) {
      await new Promise((done) => setTimeout(done, 900));
      if (pkg === MOVIES) {
        on.AndroidApp(pkg);
        on.AndroidShow();
        document.querySelector('#screen').after(film);
        return play(true, 1122000);
      }
      const { label } = document.querySelector(`[data-pkg="${pkg}"]`).dataset;
      setTimeout(() => on.Toast(say(`On your PC, ${label} opens here.`, `En tu PC, aquí se abre ${label}.`)));
    },
    androidInput({ t: kind, code, up, to }) { if (kind === 'seek') play(playing, to); else if (kind === 'key' && !up) press[code]?.(); },
    androidAction: (action) => { if (['tv', 'back', 'kill'].includes(action)) leave(); },
    toggleFullscreen: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()),
    quit: () => window.frameElement?.dispatchEvent(new Event('quit')),
  };
  window.tv = new Proxy(known, { get: (o, name) => o[name] ?? (/^on[A-Z]/.test(name) ? (listener) => { on[name.slice(2)] = listener; } : needsPC) });
  document.addEventListener('fullscreenchange', () => on.Fullscreen(Boolean(document.fullscreenElement)));
  window.useTheme = (name) => { prefs.theme = name; applyPrefs(); };

  // the website can show another time of day: the app's clock moves with it
  const Now = Date, clocks = { dawn: [7, 12], day: [14, 47], sunset: [20, 26], night: [22, 40] };
  let ahead = 0;
  window.Date = class extends Now {
    constructor(...parts) { super(...(parts.length ? parts : [Now.now() + ahead])); }
    static now() { return Now.now() + ahead; }
  };
  window.useHour = (name) => { ahead = new Now().setHours(...clocks[name]) - Now.now(); tick(); document.documentElement.dataset.time = name; };

  // the page reads its texts before anything else, so they cannot come later
  if (spanish) {
    const request = new XMLHttpRequest();
    request.open('GET', 'locales/es.json', false);
    request.send();
    known.texts = JSON.parse(request.responseText);
  }

  // nothing is saved in the visitor's browser
  const memory = {};
  Object.defineProperty(window, 'localStorage', { value: { getItem: (key) => memory[key] ?? null, setItem: (key, value) => { memory[key] = String(value); } } });

  // the page around it keeps the wheel, and also the keyboard until someone clicks on it
  const { focus } = HTMLElement.prototype;
  HTMLElement.prototype.focus = function (options) {
    if (document.hasFocus()) focus.call(this, options); else if (this.matches('main .tile')) window.theme.focus(this);
  };
  addEventListener('wheel', (e) => e.stopImmediatePropagation(), true);
})();
