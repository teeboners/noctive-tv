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

// How an icon (size × size RGBA pixels) fits its tile. Most are a plate with the logo on it: without its margins, the plate takes up the whole
// tile, and its edge color fills what is left at the corners. A loose logo gets some room around it, like the official ones
function fitOf(px, size) {
  const solid = (x, y) => x >= 0 && y >= 0 && x < size && y < size && px[(y * size + x) * 4 + 3] > 127;
  let left = size, top = size, right = -1, bottom = -1, visible = 0;
  const edge = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (!solid(x, y)) continue;
    visible++;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    if (!solid(x - 1, y) || !solid(x + 1, y) || !solid(x, y - 1) || !solid(x, y + 1)) edge.push((y * size + x) * 4);
  }
  if (!visible) return {};
  const w = right - left + 1, h = bottom - top + 1, full = visible / (w * h), square = Math.min(w, h) / Math.max(w, h) > .85;
  const color = [0, 1, 2].map((i) => Math.round(edge.reduce((sum, at) => sum + px[at + i], 0) / edge.length));
  const even = edge.filter((at) => color.every((c, i) => Math.abs(px[at + i] - c) < 40)).length / edge.length > .9;
  const crop = { '--crop': `inset(${[top, size - 1 - right, size - 1 - bottom, left].map((n) => `${n / size * 100}%`).join(' ')})` };
  if (!square || full < (even ? .75 : .9)) return { ...crop, '--fit': .62 }; // a disc fills 78% of its square: it passes if its edge is of one color
  const hex = `#${color.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  return { ...crop, '--fit': 1, '--face': hex, '--screen': hex, '--screen-ink': inkOn(hex) };
}

if (typeof document !== 'undefined') {
  const root = document.documentElement, $ = (s) => document.querySelector(s);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const tiles = () => [...document.querySelectorAll('#shelf .tile')], first = () => $('#shelf [data-app=youtube]'); // the one chosen at the start
  let current = null, shown = null, curtain = null, lastTurn = 0;

  // Curtain and Dial show the chosen app big, with a size that lets the longest word fit whole in the curtain's opening
  const fontSize = (name) => Math.min(name.length > 14 ? 7.4 : name.length > 10 ? 8.4 : 11.6, 66 / Math.max(...name.split(/\s+/).map((p) => p.length)));
  // dresses an element like an app's tile: its colors and its icon
  function copy(tile, el) {
    el.setAttribute('style', tile.getAttribute('style') ?? '');
    for (const n of ['transform', 'opacity', 'pointer-events']) el.style.removeProperty(n);
    if (tile.dataset.app) el.dataset.app = tile.dataset.app; else delete el.dataset.app;
    el.querySelector('.art').replaceChildren(tile.querySelector('svg, img').cloneNode(true));
  }
  function show(tile) {
    if (!tile || tile === shown) return;
    shown = tile;
    const p = $('#preview'), name = tile.dataset.label;
    copy(tile, p);
    p.style.setProperty('--size', `${fontSize(name)}rem`);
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
    copy,
    current: () => current,
    use(name) {
      if (root.dataset.theme === name) return;
      curtain?.release();
      root.dataset.theme = name;
      root.dataset.phase ??= 'menu';
      shown = null;
      if (name === 'curtain') curtain ??= newCurtain();
      mark(current ?? first());
      choose(false);
    },
    focus(el) {
      const tile = el.closest('.tile');
      if (!tile) return;
      mark(tile);
      choose();
    },
    // the mouse chooses as it passes over, but only if it really moved: the tiles also slide by themselves underneath it
    hover(e) {
      const tile = e.target.closest?.('.tile');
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
    },
    opening(tile) {
      mark(tile);
      $('.blind b').textContent = tile.dataset.label;
      if (root.dataset.theme === 'curtain') curtain.opening(); else root.dataset.phase = 'opening';
      showDetail();
    },
    opened(ready) { if (root.dataset.theme === 'curtain') curtain.open(ready); else { ready(); root.dataset.phase = 'watching'; } },
    menu(ready = () => {}) { if (root.dataset.theme === 'curtain') curtain.back(ready); else { ready(); root.dataset.phase = 'menu'; } showDetail(); },
    zoom(tile, zoom) { for (const el of tile === shown ? [tile, $('#preview')] : [tile]) el.style.setProperty('--zoom', zoom); },
    // how an app that is not one of the official ones looks, taken from its icon
    tint(tile, img) {
      const size = 96, c = Object.assign(document.createElement('canvas'), { width: size, height: size }).getContext('2d', { willReadFrequently: true });
      c.drawImage(img, 0, 0, size, size);
      const px = c.getImageData(0, 0, size, size).data;
      for (const [k, v] of Object.entries({ ...colorsFrom(toneOf(px)), ...fitOf(px, size) })) tile.style.setProperty(k, v);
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
    const a = (-150 + k * 15) * Math.PI / 180, p = (r) => `${274 + Math.sin(a) * r} ${222 - Math.cos(a) * r}`;
    return `<path d="M${p(174)}L${p(k % 5 ? 186 : 200)}"/>`;
  }).join('');
}

if (typeof module !== 'undefined') module.exports = { THEMES, timeOfDay, inkOn, toneOf, colorsFrom, fitOf };
