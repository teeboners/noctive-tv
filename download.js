// Downloads a file whose SHA-256 is known. It only gets its name once it has arrived whole: if it's there, it's good.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { t } = require('./i18n');

// onProgress gets the fraction done, from 0 to 1. The last three are what to tell the person if it goes wrong.
async function download({ url, file, size, sha256 }, onProgress, { failed, cutOff, damaged }) {
  if (fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const part = `${file}.partial`;
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) throw new Error(t(failed));
  const hash = crypto.createHash('sha256');
  let got = 0;
  await pipeline(Readable.fromWeb(res.body), async function* (chunks) {
    for await (const chunk of chunks) { got += chunk.length; hash.update(chunk); onProgress(Math.min(got / size, 1)); yield chunk; }
  }, fs.createWriteStream(part)).catch((error) => {
    // this is how fetch says it got cut off; disk errors go through as they are
    throw error instanceof TypeError ? new Error(t(cutOff)) : error;
  });
  if (hash.digest('hex') !== sha256) {
    fs.rmSync(part, { force: true });
    throw new Error(t(damaged));
  }
  fs.renameSync(part, file);
}

module.exports = { download };
