const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// overlay.js runs in the page: this gives it just what it would find there. say(name, text, old) adds a line to the chat, the way the pages do,
// and wait(ms) lets time go by. saved: what the browser has stored, or null if it stores nothing.
function party(saved) {
  let now = 0, timers = [];
  const element = (more) => {
    const on = {}, classes = new Set();
    return { classes, classList: { add: (name) => classes.add(name), toggle: (name, yes) => (yes ? classes.add(name) : classes.delete(name)) },
      addEventListener(type, fn) { on[type] = fn; }, fire(type, event = {}) { on[type]?.(event); }, ...more };
  };
  const line = (from) => {
    const it = element({ textContent: from.textContent, style: { ...from.style, setProperty(name, value) { this[name] = value; } }, dataset: { ...from.dataset } });
    return Object.assign(it, { cloneNode: () => line(it), remove() { list.children = list.children.filter((other) => other !== it); } });
  };
  const list = { children: [], append(added) { list.children.push(added); }, get firstChild() { return list.children[0]; } };
  const box = element({ value: '', focused: false, focus() { box.focused = true; box.fire('focus'); }, blur() { box.focused = false; } });
  const form = element({ text: box, querySelector: () => element() });
  const over = element({ querySelector: (what) => (what === 'ol' ? list : form) }), chat = { lastChild: null }, check = element({ checked: false });
  const store = () => { if (!saved) throw new Error('Nothing is stored here.'); return saved; };
  const page = vm.createContext({ over, check, chat, localStorage: { getItem: (key) => store()[key] ?? null, setItem: (key, value) => { store()[key] = value; } },
    setTimeout: (fn, ms) => { timers.push({ at: now + ms, fn }); return timers.at(-1); }, clearTimeout: (timer) => { timers = timers.filter((other) => other !== timer); } });
  vm.runInContext(`${fs.readFileSync(path.join(__dirname, 'overlay.js'), 'utf8')}\nthis.show = chatOnPicture(over, check, chat);`, page);
  return {
    box, turn(on) { check.checked = on; check.fire('change'); }, isOn: () => over.classes.has('on'),
    say(name, text, old) {
      chat.lastChild = line({ textContent: name ? `${name} ${text}` : text, style: {}, dataset: {} });
      if (name) page.dress(chat.lastChild, name);
      page.show(old);
    },
    wait(ms) { now += ms; const due = timers.filter(({ at }) => at <= now); timers = timers.filter(({ at }) => at > now); for (const { fn } of due) fn(); },
    all: () => list.children.map((l) => l.textContent), seen: () => list.children.filter((l) => !l.classes.has('gone')).map((l) => l.textContent),
    people: () => list.children.map((l) => [l.style['--c'], l.dataset.who]),
  };
}

test('the choice to see the chat on the picture is remembered, and starts off', () => {
  const saved = {}, first = party(saved);
  assert.equal(first.isOn(), false);
  first.turn(true);
  assert.deepEqual([first.isOn(), party(saved).isOn()], [true, true]);
  first.turn(false);
  assert.deepEqual([first.isOn(), party(saved).isOn()], [false, false]);

  const strict = party(null); // a browser that stores nothing
  strict.turn(true);
  assert.equal(strict.isOn(), true);
});

test('each message hides by itself, the long ones later, and only the last few are kept', () => {
  const { say, wait, seen, all } = party({}), long = 'x'.repeat(200);
  say('Zoe', 'from before', true);
  assert.deepEqual([seen(), all()], [[], ['Zoe from before']]); // it doesn't pop up, but it's there when the mouse moves
  say('Amy', 'hello');
  say('Leo', long);
  assert.deepEqual(seen(), ['Amy hello', `Leo ${long}`]);
  wait(9000);
  assert.deepEqual(seen(), [`Leo ${long}`]);
  wait(10000);
  assert.deepEqual([seen(), all()], [[], ['Zoe from before', 'Amy hello', `Leo ${long}`]]);
  for (let i = 1; i <= 7; i++) say('Amy', String(i));
  assert.deepEqual(all(), ['Amy 3', 'Amy 4', 'Amy 5', 'Amy 6', 'Amy 7']);
});

test('the box gives the keyboard back with Esc, or after a while with nothing written', () => {
  const { box, wait } = party({});
  box.focus();
  box.fire('keyup', { key: 'a' });
  assert.equal(box.focused, true);
  box.fire('keyup', { key: 'Escape' });
  assert.equal(box.focused, false);

  box.focus();
  wait(9000);
  box.value = 'half a mess';
  box.fire('input');
  wait(60000);
  assert.equal(box.focused, true); // they are still thinking
  box.value = '';
  box.fire('input');
  wait(9000);
  assert.equal(box.focused, true);
  wait(1000);
  assert.equal(box.focused, false);
});

test('each person keeps a color of their own, always light, and their initial. The party’s own messages have neither', () => {
  const { say, people } = party({});
  for (const name of ['amy', 'Leo', 'amy', '', '😎 Zoe']) say(name, 'hello');
  const [amy, leo, again, own, zoe] = people();
  assert.deepEqual(again, amy);
  assert.deepEqual(own, [undefined, undefined]);
  assert.deepEqual([amy[1], leo[1], zoe[1]], ['A', 'L', '😎']);
  assert.equal(new Set([amy[0], leo[0], zoe[0]]).size, 3);
  for (const [color] of [amy, leo, zoe]) assert.match(color, /^hsl\(\d+, 100%, 82%\)$/);
});
