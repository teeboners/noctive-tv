const root = document.documentElement;
const wide = matchMedia('(min-width: 1000px) and (min-height: 560px) and (min-aspect-ratio: 5/4) and (prefers-reduced-motion: no-preference)');
const live = () => root.classList.toggle('live', wide.matches);
live();
wide.addEventListener('change', live);
const hour = new Date().getHours(); // the window on this page keeps the same hours as the one in the app
root.dataset.hour = hour >= 6 && hour < 9 ? 'dawn' : hour >= 9 && hour < 19 ? 'day' : hour >= 19 && hour < 22 ? 'sunset' : 'night';

document.addEventListener('DOMContentLoaded', () => {
  const $ = (selector) => document.querySelector(selector), all = (selector) => [...document.querySelectorAll(selector)];
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const near = (element, margin, act) => new IntersectionObserver(([entry]) => act(entry.isIntersecting), { rootMargin: margin }).observe(element);

  // on big screens, scrolling walks up to the monitor until the app fills the page
  const home = $('.home'), stage = $('.stage'), screen = $('.screen'), strip = $('.try');
  const part = (from, to, p) => Math.max(0, Math.min(1, (p - from) / (to - from)));
  const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
  function walk() {
    if (!wide.matches) return;
    const { clientWidth: vw, clientHeight: vh } = root, p = part(0, home.offsetHeight - vh, scrollY), go = ease(part(.06, .86, p)), gone = part(0, .24, p);
    const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = screen, free = vh - strip.offsetHeight;
    const k = 1 + (Math.min((vw - 64) / w, (free - 64) / h) - 1) * go;
    for (const [name, value] of Object.entries({ '--k': k, '--x': `${(vw / 2 - x - w / 2) * go}px`, '--y': `${(free / 2 - y - h / 2) * go}px`, '--far': 1 + .08 * go, '--gone': gone, '--in': ease(part(.55, .92, p)) })) stage.style.setProperty(name, value);
    stage.classList.toggle('walking', go > 0 && go < 1);
    stage.classList.toggle('left', gone === 1);
  }
  walk();
  addEventListener('scroll', walk, { passive: true });
  addEventListener('resize', walk);
  const arrive = () => scrollTo({ top: home.offsetHeight - innerHeight });
  $('a[href="#try"]').addEventListener('click', (e) => { if (wide.matches) { e.preventDefault(); arrive(); } });
  strip.addEventListener('focusin', (e) => { if (wide.matches && e.target.matches(':focus-visible')) arrive(); });

  // the film
  const film = $('#film');
  $('#watch').addEventListener('click', (e) => { e.preventDefault(); film.showModal(); film.querySelector('video').play(); });
  film.addEventListener('close', () => film.querySelector('video').pause());
  film.addEventListener('click', (e) => { if (e.target === film) film.close(); });

  // the app's own menu, in the monitor
  const themes = all('[name=theme]'), hours = all('[name=hour]');
  let frame, chosen;
  const inApp = () => frame?.contentWindow;
  function open() {
    frame = Object.assign(document.createElement('iframe'), { src: screen.dataset.app, title: screen.dataset.title, allow: 'fullscreen' });
    frame.style.opacity = 0;
    const fit = () => { frame.style.transform = `scale(${screen.clientWidth / 1280}, ${screen.clientHeight / 720})`; };
    fit();
    new ResizeObserver(fit).observe(screen);
    frame.addEventListener('load', () => {
      const page = frame.contentDocument.documentElement;
      inApp().useTheme(themes.find((radio) => radio.checked).value);
      if (chosen) inApp().useHour(chosen);
      new MutationObserver(() => { themes.find((radio) => radio.value === page.dataset.theme).checked = true; }).observe(page, { attributeFilter: ['data-theme'] });
      setTimeout(() => { frame.style.opacity = ''; }, 400);
    });
    screen.append(frame);
  }
  if (document.readyState === 'complete') open(); else addEventListener('load', () => setTimeout(open, 200));
  themes.forEach((radio) => radio.addEventListener('change', () => inApp()?.useTheme?.(radio.value)));

  // the time of day, in the room and in the app
  let photo = $('.photo');
  photo.dataset.hour = root.dataset.hour;
  hours.find((radio) => radio.value === root.dataset.hour).checked = true;
  async function turn(to) {
    root.dataset.hour = chosen = to;
    inApp()?.useHour?.(to);
    const next = photo.cloneNode(true);
    next.dataset.hour = to;
    next.style.opacity = 0;
    photo.after(next);
    await Promise.all([...next.children].map((layer) => Object.assign(new Image(), { src: /url\("(.+?)"\)/.exec(getComputedStyle(layer).backgroundImage)[1] }).decode().catch(() => {})));
    if (root.dataset.hour !== to) return next.remove(); // another hour was chosen meanwhile
    const last = photo;
    photo = next;
    await next.animate({ opacity: [0, 1] }, { duration: still.matches ? 0 : 900, easing: 'ease' }).finished;
    next.style.opacity = '';
    last.remove();
  }
  hours.forEach((radio) => radio.addEventListener('change', () => turn(radio.value)));

  // the watch party: one movie, painted on every screen of the building
  const party = $('.party'), movie = $('.wall video'), screens = all('.wall canvas').map((canvas) => canvas.getContext('2d'));
  let wanted = !still.matches, seen = false;
  const paint = () => {
    if (movie.readyState > 1) for (const screen of screens) screen.drawImage(movie, 0, 0, screen.canvas.width, screen.canvas.height);
    if (!movie.paused) requestAnimationFrame(paint);
  };
  const roll = () => { party.classList.toggle('paused', !wanted); if (wanted && seen) movie.play().catch(() => {}); else movie.pause(); };
  movie.addEventListener('play', paint);
  near($('.building'), '100px', (visible) => { seen = visible; roll(); });
  $('#pause').addEventListener('click', () => { wanted = !wanted; roll(); });
});
