// English is the source language: the code and the pages hold the English text, and that text is the key to its translation in
// locales/*.json. This runs in the main process, in the TV window, and inside the pages that other devices open (see browser.js),
// which may be old: 2018 syntax only (a test checks it).
const LANGUAGES = { en: 'English', es: 'Español', fr: 'Français', 'pt-BR': 'Português (Brasil)' }; // same order in the installer

let texts = {};
const setTexts = (dictionary) => { texts = dictionary; };
const t = (text, params) => (texts[text] || text).replace(/\{(\w+)\}/g, (hole, name) => (params && name in params ? params[name] : hole));
// marks text that travels in English and is translated where it is shown
const en = (text) => text;

// Translates what the page was written with and remembers the English, so the language can change without reloading: a reload would
// cut off whoever is watching. What the page writes later goes through t().
const written = new Map(); // text or attribute → { english, shown }
function translatePage() {
  if (!written.size) {
    document.querySelectorAll('title, body :not(script)').forEach((el) => {
      const attributes = ['title', 'aria-label', 'placeholder', 'data-label'].map((name) => el.getAttributeNode(name));
      [...el.childNodes].filter((node) => node.nodeType === 3).concat(attributes)
        .forEach((node) => { if (node && node.nodeValue.trim()) written.set(node, { english: node.nodeValue, shown: node.nodeValue }); });
    });
  }
  written.forEach((entry, node) => {
    if (node.nodeValue !== entry.shown) return; // the page has changed it since then
    const text = entry.english.trim();
    entry.shown = node.nodeValue = entry.english.replace(text, () => t(text));
  });
}

if (typeof module !== 'undefined') module.exports = { LANGUAGES, setTexts, t, en };
