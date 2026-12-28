// New versions. When it opens, the TV asks GitHub for the latest release, and the menu offers it if it's newer. Nothing is downloaded
// until someone presses the button.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { download } = require('./download');
const { t, en } = require('./i18n');

const REPO = 'teeboners/noctive-tv', FILE = 'Noctive-TV-Setup.exe';
const DIR = path.join(process.env.LOCALAPPDATA, 'NoctiveTV', 'update');
const installer = ({ sha256 }) => path.join(DIR, sha256, FILE); // under its own hash: a release can be published again with another file

// { version, size, sha256 } of the latest release, or null if this one is up to date
async function findUpdate(current) {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`);
    const { tag_name: tag, assets } = await res.json();
    const { size, digest } = assets.find(({ name }) => name === FILE);
    const [, version] = tag.match(/^v(\d+\.\d+\.\d+)$/), [, sha256] = digest.match(/^sha256:([\da-f]{64})$/);
    if (version.localeCompare(current, 'en', { numeric: true }) > 0) return { version, size, sha256 };
    await fs.promises.rm(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); // the installer this version came from, which may still be closing
  } catch { /* no internet, or a release without its installer: it asks again the next time the TV opens */ }
  return null;
}

const downloadUpdate = (update, onProgress) => download(
  { url: `https://github.com/${REPO}/releases/download/v${update.version}/${FILE}`, file: installer(update), size: update.size, sha256: update.sha256 }, onProgress, {
    failed: en('Couldn’t download the new version. Check your internet connection and try again.'),
    cutOff: en('The download of the new version got cut off. Try again.'),
    damaged: en('The new version arrived damaged. Try again.'),
  });

// Installs it without asking anything and opens the TV again, already updated. The TV has to close right away: the installer waits
// about a second and then closes it by force. Windows' Smart App Control may refuse an installer that was just published and accept
// it seconds later, so it's worth trying again.
async function installUpdate(update, pause = 10000) {
  for (let tries = 1; ; tries++) {
    try { return await once(spawn(installer(update), ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }), 'spawn'); } catch {
      if (tries === 4) throw new Error(t('Windows didn’t let the new version install. You can download it from {page}', { page: `github.com/${REPO}/releases/latest` }));
      await sleep(pause);
    }
  }
}

module.exports = { REPO, FILE, findUpdate, downloadUpdate, installUpdate };
