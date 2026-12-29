const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build, version } = require('./package.json');

const SITE = 'https://teeboners.github.io/noctive-tv/', DOCS = path.join(__dirname, 'docs');
const read = (file) => fs.readFileSync(path.join(DOCS, file), 'utf8');
const pages = { 'index.html': read('index.html'), 'es/index.html': read('es/index.html') };
// The website runs a copy of the app's own page. After changing the page, copy it again: node website.test.js --copy
const ROOT = path.join(DOCS, 'app');
const copied = ['index.html', 'i18n.js', 'nav.js', 'overlay.js', 'locales/es.json', ...fs.readdirSync('themes', { recursive: true }).map((file) => path.join('themes', file))
  .filter((file) => /\.(css|js|jpg|woff2|txt)$/.test(file) && !file.endsWith('.test.js'))];
const forWebsite = (file) => (file === 'index.html' ? Buffer.from(fs.readFileSync(file, 'utf8').replace('<script src="i18n.js">', '<script src="demo.js"></script>$&')) : fs.readFileSync(file));
if (process.argv.includes('--copy')) {
  for (const file of copied) {
    fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, file), forWebsite(file));
  }
}
const content = (buffer) => buffer.toString('latin1').replaceAll('\r\n', '\n'); // Git may change how lines end in one of the two
test('the website runs the same page as the app', () => {
  for (const file of copied) assert.ok(fs.existsSync(path.join(ROOT, file)) && content(fs.readFileSync(path.join(ROOT, file))) === content(forWebsite(file)), `${file} changed: node website.test.js --copy`);
  assert.ok(read('app/demo.js').includes(`version: '${version}'`), 'docs/app/demo.js shows another version');
});

const links = (html) => [...[...html.matchAll(/\s(?:href|src|content)="([^"\s]+)"/g)].map(([, url]) => url),
  ...[...html.matchAll(/\ssrcset="([^"]+)"/g)].flatMap(([, set]) => set.split(/,\s*/).map((one) => one.split(' ')[0]))].filter((url) => !/^#[\da-f]{6}$/.test(url));

test('every file and every section the website points to exists', () => {
  const wanted = [...read('site.css').matchAll(/url\(([^)]+)\)/g)].map(([, url]) => url);
  for (const [page, html] of Object.entries(pages)) {
    for (const url of links(html)) {
      if (url.startsWith('#')) assert.ok(html.includes(`id="${url.slice(1)}"`), `${page}: ${url}`);
      else if (url.startsWith(SITE)) wanted.push(url.slice(SITE.length));
      else if (/^[\w./-]+$/.test(url) && /[./]/.test(url)) wanted.push(path.join(path.dirname(page), url));
    }
  }
  assert.ok(wanted.length > 60);
  assert.deepEqual(wanted.filter((file) => !fs.existsSync(path.join(DOCS, file))), []);
});

test('both languages are the same page: same tags, same order, same links to GitHub', () => {
  const shape = (html) => [...html.matchAll(/<\/?([a-z]\w*)(?:[^>]*?\sid="(\w+)")?/g)].map(([, tag, id]) => (id ? `${tag}#${id}` : tag));
  const github = (html) => links(html).filter((url) => url.startsWith('https://github.com/'));
  assert.deepEqual(shape(pages['es/index.html']), shape(pages['index.html']));
  assert.deepEqual(github(pages['es/index.html']), github(pages['index.html']));
});

test('the download button gets the file that npm run dist builds', () => {
  const installer = build.artifactName.replace('${ext}', 'exe');
  for (const html of Object.values(pages)) assert.equal(links(html).filter((url) => url.endsWith(`/releases/latest/download/${installer}`)).length, 4);
});
