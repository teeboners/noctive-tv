// A temporary public link for the watch party: a Cloudflare "quick tunnel" (trycloudflare.com), free and with no account.
// It opens no ports on the router: cloudflared connects out to Cloudflare and brings visitors back in. Once closed, the link is
// gone. Cloudflare offers it for testing, with no promise that it will always be up.
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { Resolver } = require('node:dns/promises');
const { setTimeout: sleep } = require('node:timers/promises');
const { download } = require('./download');
const { t, en } = require('./i18n');

// Pinned version, with the SHA-256 that Cloudflare publishes in its notes: a newer one could change what it prints on startup.
const VERSION = '2026.11.2', SIZE = 55470800, SHA256 = '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113';
const DOWNLOAD = `https://github.com/cloudflare/cloudflared/releases/download/${VERSION}/cloudflared-windows-amd64.exe`;
const DIR = path.join(process.env.LOCALAPPDATA, 'NoctiveTV', 'cloudflared');
// Under its own name: one left running can be closed without touching a cloudflared the PC uses for something else.
const EXE = path.join(DIR, `noctivetv-tunnel-${VERSION}.exe`);

// Downloaded the first time a party is created (53 MB). onProgress gets the fraction done, from 0 to 1.
const ensureCloudflared = (onProgress) => download({ url: DOWNLOAD, file: EXE, size: SIZE, sha256: SHA256 }, onProgress, {
  failed: en('Couldn’t download what the public link needs. Check your internet connection and try again.'),
  cutOff: en('The download for the public link got cut off. Try again.'),
  damaged: en('The download for the public link arrived damaged. Try again.'),
});

// One left running (the TV closed abruptly) points to a port that another program may use later.
const closeOrphans = () => new Promise((resolve) => execFile('taskkill', ['/F', '/IM', path.basename(EXE)], { windowsHide: true }, () => resolve()));

// It gets its own user folder: if the PC has a tunnel set up (~/.cloudflared/config.yml), the quick one would not open, and
// this way that setup is left alone too.
async function startCloudflared(port) {
  await closeOrphans();
  return spawn(EXE, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`],
    { windowsHide: true, env: { ...process.env, HOME: DIR, USERPROFILE: DIR } });
}

// On startup, cloudflared first prints the link and then "Registered tunnel connection", once it is ready for visitors.
// Its errors mention its API (https://api.trycloudflare.com/tunnel), which is not the link.
const LINK = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;
const READY = /Registered tunnel connection/;

// The link's name takes a few seconds longer to exist. Whoever opens it before that gets an error from their browser, and their network may
// go on saying it doesn't exist for a minute. So Cloudflare's own name servers are asked until they know it, or until patience (ms) runs
// out: any other one in between would remember that wrong answer too. If they can't be reached, it waits longer than it usually takes.
async function nameExists(url, patience) {
  const { hostname } = new URL(url), until = Date.now() + patience, dns = new Resolver({ timeout: 2000, tries: 2 });
  dns.setServers(['1.1.1.1', '8.8.8.8']);
  const names = await dns.resolveNs('trycloudflare.com').catch(() => []);
  const servers = await Promise.all(names.map((name) => dns.resolve4(name).catch(() => [])));
  if (!servers.flat().length) return sleep(10000, true);
  dns.setServers(servers.flat());
  while (!await dns.resolve4(hostname).catch(() => null)) {
    if (Date.now() > until) return false;
    await sleep(500);
  }
  return true;
}

// Resolves with { url, close } once the link works. onEnd reports a later drop (no internet, or Cloudflare closed it); closing
// it with close() does not.
// One in ten names takes minutes to exist: it is quicker to ask for another link. The last one gets over a minute, for networks that answer
// in the name servers' place and remember that it didn't exist.
async function openTunnel(port, onEnd, start = startCloudflared, reachable = nameExists) {
  for (const patience of [15000, 15000, 75000]) {
    const link = await tryTunnel(port, onEnd, start, (url) => reachable(url, patience));
    if (link) return link;
  }
  throw new Error(t('Couldn’t create the public link: {why}', { why: t('Cloudflare took too long to respond.') }));
}
// the same, or null if its name doesn't exist yet
async function tryTunnel(port, onEnd, start, reachable) {
  const proc = await start(port);
  return new Promise((resolve, reject) => {
    const log = [];
    let url = null, state = 'opening', rest = '';
    const limit = setTimeout(() => end(t('Cloudflare took too long to respond.')), 45000);
    function end(why) {
      if (state === 'closed') return;
      const was = state;
      state = 'closed';
      clearTimeout(limit);
      proc.kill();
      if (was !== 'open') reject(new Error(t('Couldn’t create the public link: {why}', { why })));
      else if (why) onEnd(why);
    }
    // lines may arrive split in two
    function read(chunk) {
      const lines = (rest + chunk).split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) {
        if (/\b(ERR|error|failed)\b/i.test(line)) log.push(line.replace(/^\S+\s+\w{3}\s+/, '').slice(0, 200));
        url ??= line.match(LINK)?.[0];
        if (url && state === 'opening' && READY.test(line)) {
          state = 'ready';
          clearTimeout(limit);
          reachable(url).then((exists) => {
            if (state !== 'ready') return; // it dropped in the meantime
            state = exists ? 'open' : 'closed';
            if (!exists) proc.kill();
            resolve(exists ? { url, close: () => end('') } : null);
          });
        }
      }
    }
    proc.stdout.on('data', read);
    proc.stderr.on('data', read);
    proc.on('error', (error) => end(error.message));
    proc.on('exit', () => end(log.at(-1) ?? t('cloudflared closed. Check your internet connection and try again.')));
  });
}

module.exports = { EXE, ensureCloudflared, closeOrphans, openTunnel };
