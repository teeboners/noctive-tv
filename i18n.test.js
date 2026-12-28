const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { LANGUAGES, setTexts, t } = require('./i18n');

// names and words that are the same in every language
const SAME = new Set(['Noctive TV', 'Noctive', 'TV', 'Android', 'Play Store', 'Downloader', 'YouTube', 'YouTube Music', 'Spotify', 'Twitch', 'Kick', 'OK', 'Normal', '.apk .apkm .xapk .apks']);

// every text the app can show: what goes through t() or en(), and what the pages are written with
const used = new Set();
for (const file of ['.', 'themes'].flatMap((dir) => fs.readdirSync(path.join(__dirname, dir)).map((name) => path.join(dir, name)))) {
  if (!/\.(js|html)$/.test(file) || file.endsWith('.test.js')) continue;
  const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
  for (const [, text] of source.matchAll(/(?<![\w$.])(?:t|en)\('([^']+)'/g)) used.add(text);
  if (file.endsWith('.js')) continue;
  const page = source.replace(/<!--.*?-->|<(script|style|svg)\b.*?<\/\1>/gs, '');
  for (const [, text = '', attribute = ''] of page.matchAll(/>([^<]+)|\s(?:title|aria-label|placeholder|data-label)="([^"]+)"/g)) used.add((text || attribute).trim());
}
for (const text of [...used].filter((text) => !/\p{L}/u.test(text) || SAME.has(text))) used.delete(text);

const holes = (text) => (text.match(/\{\w+\}/g) ?? []).sort();

for (const [code, name] of Object.entries(LANGUAGES).filter(([code]) => code !== 'en')) {
  test(`${name}: nothing missing, nothing left over`, () => {
    const texts = require(`./locales/${code}.json`);
    assert.deepStrictEqual([...used].filter((text) => !texts[text]), [], 'not translated');
    assert.deepStrictEqual(Object.keys(texts).filter((text) => !used.has(text)), [], 'no longer used');
    for (const [text, translation] of Object.entries(texts)) assert.deepStrictEqual(holes(translation), holes(text), text);
  });
}

test('the holes in a text get filled in, translated or not', () => {
  assert.strictEqual(t('{name} is installed.', { name: 'Kick' }), 'Kick is installed.');
  setTexts({ '{name} is installed.': 'Se instaló {name}.' });
  assert.strictEqual(t('{name} is installed.', { name: 'Kick' }), 'Se instaló Kick.');
  assert.strictEqual(t('{what} is this', {}), '{what} is this');
  setTexts({});
});

if (process.env.LIST) console.log(JSON.stringify([...used], null, 1));
