// The menu's three themes. The page is the same in all of them; this is what each one does differently when choosing, opening, and coming
// back.
const THEMES = { window: { accent: '#ffc3a4' }, curtain: { accent: '#ffcb7a' }, dial: { accent: '#ff4a2b' } };

// shortcut: the same hours all year; if it bothers anyone that it gets dark earlier in winter, work them out from the date
const timeOfDay = (hour) => (hour >= 6 && hour < 9 ? 'dawn' : hour >= 9 && hour < 19 ? 'day' : hour >= 19 && hour < 22 ? 'sunset' : 'night');

// dark or light text on a #rrggbb color, whichever has more contrast
function inkOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
  return .2126 * r + .7152 * g + .0722 * b > .18 ? '#14181d' : '#ffffff';
}

// The hue and saturation that rule an icon (RGBA pixels): vivid colors weigh more than grays, white, and black
function toneOf(px) {
  let x = 0, y = 0, weight = 0, visible = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    visible++;
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]], max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    if (d < 24) continue;
    const h = (max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d) * Math.PI / 3;
    x += Math.cos(h) * d; y += Math.sin(h) * d; weight += d;
  }
  if (!visible || weight / visible < 12) return { h: 210, s: 0 }; // almost all gray
  return { h: Math.round((Math.atan2(y, x) * 180 / Math.PI + 360) % 360), s: Math.min(1, Math.hypot(x, y) / weight) };
}
function colorsFrom({ h, s }) {
  const c = (saturation, lightness) => `hsl(${h} ${Math.round(saturation * s)}% ${lightness}%)`;
  return { '--face': c(45, 20), '--light': c(85, 74), '--light-ink': c(60, 12), '--screen': c(60, 24), '--screen-ink': '#fff' };
}

if (typeof document !== 'undefined') {
  const root = document.documentElement, $ = (s) => document.querySelector(s);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const tiles = () => [...document.querySelectorAll('#shelf .tile')], first = () => $('#shelf [data-app=youtube]'); // the one chosen at the start
  let current = null, shown = null, curtain = null, lastTurn = 0;

  // Curtain and Dial show the chosen app big, with a size that lets the longest word fit whole in the curtain's opening
  const fontSize = (name) => Math.min(name.length > 14 ? 7.4 : name.length > 10 ? 8.4 : 11.6, 66 / Math.max(...name.split(/\s+/).map((p) => p.length)));
  function show(tile) {
    if (!tile || tile === shown) return;
    shown = tile;
    const p = $('#preview'), name = tile.dataset.label;
    p.setAttribute('style', tile.getAttribute('style') ?? '');
    for (const n of ['transform', 'opacity', 'pointer-events']) p.style.removeProperty(n);
    p.style.setProperty('--size', `${fontSize(name)}rem`);
    if (tile.dataset.app) p.dataset.app = tile.dataset.app; else delete p.dataset.app;
    p.querySelector('.art').replaceChildren(tile.querySelector('svg, img').cloneNode(true));
    p.querySelector('b').textContent = name;
    showDetail();
  }
  function showDetail() {
    const note = shown?.querySelector('small:not([hidden])')?.textContent;
    $('#preview small').textContent = root.dataset.phase === 'opening' ? t('Opening…') : note || t('Press OK to open');
  }

  // the light's color as [r, g, b] from 0 to 1, however it is written
  const pen = document.createElement('canvas').getContext('2d');
  function light(tile) {
    pen.fillStyle = getComputedStyle(tile).getPropertyValue('--light').trim() || '#e3def0';
    return [1, 3, 5].map((i) => parseInt(pen.fillStyle.slice(i, i + 2), 16) / 255);
  }
  const newCurtain = () => createCurtain({ fabric: $('#fabric'), valance: $('#valance'), tiles, show, light });

  // Dial: the needle points at the center of the chosen tile and the knob turns with it
  function tune() {
    const dial = $('#dial').getBoundingClientRect(), row = current.parentElement.getBoundingClientRect(), r = current.getBoundingClientRect(), x = r.left + r.width / 2;
    root.style.setProperty('--needle', `${x - dial.left}px`);
    root.style.setProperty('--turn', `${-150 + 300 * Math.max(0, Math.min(1, (x - row.left) / row.width))}deg`);
  }

  // what each theme does when the choice changes
  function choose(animate = true) {
    const d = root.dataset.theme;
    if (d === 'curtain') return curtain.choose(tiles().indexOf(current));
    if (d === 'dial') {
      current.scrollIntoView({ block: 'nearest', inline: 'center' });
      const changes = shown !== current;
      show(current);
      if (changes && animate && !reduced.matches) {
        $('.static').animate([{ opacity: 1, backgroundPosition: '0 0' }, { opacity: .85, backgroundPosition: '17rem 23rem', offset: .8 }, { opacity: 0, backgroundPosition: '4rem 9rem' }], { duration: 300, easing: 'steps(5)' });
        $('#preview').animate([{ transform: 'translateY(-9%) scaleY(1.04)' }, { transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.2,.8,.3,1)' });
      }
      return tune();
    }
    // on the sill: the chosen one goes to the middle, measured without waiting for the tiles to finish growing
    const row = $('#shelf'), r = current.getBoundingClientRect();
    row.scrollTo({ left: row.scrollLeft + r.left + r.width / 2 - row.clientWidth / 2, behavior: animate && !reduced.matches ? 'smooth' : 'instant' });
  }
  function mark(tile) {
    if (current !== tile) { current?.classList.remove('current'); tile.classList.add('current'); current = tile; }
  }

  window.theme = {
    current: () => current,
    use(name) {
      if (root.dataset.theme === name) return;
      curtain?.release();
      root.dataset.theme = name;
      root.dataset.phase ??= 'menu';
      shown = null;
      if (name === 'curtain') curtain ??= newCurtain();
      // the options only count as "chosen" on the Dial theme's dial
      mark(name !== 'dial' && !current?.closest('#shelf') ? first() : current ?? first());
      choose(false);
    },
    focus(el) {
      const tile = el.closest('main .tile'), d = root.dataset.theme;
      if (!tile) return;
      if (d !== 'dial' && !tile.closest('#shelf')) { if (d === 'curtain') curtain.close(); return; }
      mark(tile);
      choose();
    },
    // the mouse chooses as it passes over, but only if it really moved: the tiles also slide by themselves underneath it
    hover(e) {
      const tile = e.target.closest?.(root.dataset.theme === 'dial' ? 'main .tile' : '#shelf .tile');
      if (!tile || !(e.movementX || e.movementY) || document.activeElement === tile || root.dataset.phase !== 'menu') return;
      if (document.activeElement?.matches('input, select') || (root.dataset.theme === 'curtain' && !curtain.still())) return;
      tile.focus({ preventScroll: true });
    },
    // the list of apps was rebuilt: the chosen one is still the same app
    refresh() {
      if (!current?.isConnected) {
        const same = current && tiles().find((f) => f.dataset.pkg === current.dataset.pkg);
        current = null;
        mark(same ?? first());
      }
      shown = null;
      choose(false);
      window.theme.focus(document.activeElement); // while the focus is on the options, the curtain stays closed
    },
    opening(tile) {
      mark(tile);
      $('.blind b').textContent = tile.dataset.label;
      if (root.dataset.theme === 'curtain') curtain.opening(); else root.dataset.phase = 'opening';
      showDetail();
    },
    opened(ready) { if (root.dataset.theme === 'curtain') curtain.open(ready); else { ready(); root.dataset.phase = 'watching'; } },
    menu(ready = () => {}) { if (root.dataset.theme === 'curtain') curtain.back(ready); else { ready(); root.dataset.phase = 'menu'; } showDetail(); },
    // the colors of an app that is not one of the official ones, taken from its icon
    tint(tile, img) {
      const c = Object.assign(document.createElement('canvas'), { width: 24, height: 24 }).getContext('2d', { willReadFrequently: true });
      c.drawImage(img, 0, 0, 24, 24);
      for (const [k, v] of Object.entries(colorsFrom(toneOf(c.getImageData(0, 0, 24, 24).data)))) tile.style.setProperty(k, v);
      if (tile === shown || tile === current) { shown = null; choose(false); }
    },
  };

  const clock = () => { root.dataset.time = timeOfDay(new Date().getHours()); };
  clock();
  setInterval(clock, 60000);
  new ResizeObserver(() => { if (current) choose(false); }).observe(document.body); // the casting column takes room from it too
  addEventListener('mousemove', window.theme.hover);
  document.addEventListener('focusin', (e) => window.theme.focus(e.target));
  // the mouse wheel goes along the row; in Dial, it turns the knob
  addEventListener('wheel', (e) => {
    if (root.dataset.phase !== 'menu' || e.target.closest('.modal, #onair') || !e.deltaY && !e.deltaX) return;
    const now = performance.now();
    if (now - lastTurn < 60) return;
    lastTurn = now;
    const row = root.dataset.theme === 'dial' ? [...current.parentElement.children] : tiles();
    row[row.indexOf(current) + Math.sign(e.deltaY || e.deltaX)]?.focus({ preventScroll: true });
  });
  // marks around the knob
  $('#ticks').innerHTML = Array.from({ length: 21 }, (_, k) => {
    const a = (-150 + k * 15) * Math.PI / 180, p = (r) => `${212 + Math.sin(a) * r} ${222 - Math.cos(a) * r}`;
    return `<path d="M${p(174)}L${p(k % 5 ? 186 : 200)}"/>`;
  }).join('');
}

if (typeof module !== 'undefined') module.exports = { THEMES, timeOfDay, inkOn, toneOf, colorsFrom };
