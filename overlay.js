// A party's chat on top of the picture too: the last things said, small, and a box to answer. The host has it in the TV's window (index.html),
// and each guest who turns it on, on their page, which carries this inlined (loadPage, in browser.js) and may be on an old phone: 2018 syntax
// only (a test checks it). How it looks and when it shows: themes/overlay.css.

// each person gets a color of their own, always light, and their initial: in the chat and on the picture
const hues = new Map();
function dress(line, name) {
  if (!hues.has(name)) hues.set(name, Math.round(hues.size * 137.5) % 360);
  line.style.setProperty('--c', `hsl(${hues.get(name)}, 100%, 82%)`);
  line.dataset.who = Array.from(name)[0].toUpperCase();
}

// over: what goes on the picture, a list and a form. check: the option. list: the chat.
// Returns what to call after adding a line to the chat: it goes on the picture and hides after a while, or from the start if it is old. The last
// ones are still there: they come back while the mouse moves or someone is writing.
function chatOnPicture(over, check, list) {
  const MOST = 5, KEY = 'chat on picture', lines = over.querySelector('ol'), form = over.querySelector('form'), box = form.text;
  const turn = () => { over.classList.toggle('on', check.checked); };
  try { check.checked = localStorage.getItem(KEY) === 'yes'; } catch (error) { /* starts off */ }
  turn();
  check.addEventListener('change', () => {
    turn();
    try { localStorage.setItem(KEY, check.checked ? 'yes' : 'no'); } catch (error) { /* not saved */ }
  });
  // Whoever stops writing leaves the box, and so does the keyboard: on the TV it belongs to the app. Esc, on the way up: otherwise the app would
  // get half a Back
  let idle;
  const wait = () => { clearTimeout(idle); idle = setTimeout(() => { if (!box.value.trim()) box.blur(); }, 10000); };
  box.addEventListener('focus', wait);
  box.addEventListener('input', wait);
  form.addEventListener('submit', wait);
  box.addEventListener('keyup', (e) => { if (e.key === 'Escape') box.blur(); });
  form.querySelector('button').addEventListener('mousedown', (e) => e.preventDefault()); // the button does not take the keyboard from the box
  return (old) => {
    const line = list.lastChild.cloneNode(true), hide = () => line.classList.add('gone');
    lines.append(line);
    if (lines.children.length > MOST) lines.firstChild.remove();
    if (old) hide(); else setTimeout(hide, 8000 + 50 * line.textContent.length);
  };
}
