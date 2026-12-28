// Explicit manual check: opens each installed app, without clearing data or reinstalling.
const fs = require('node:fs');
const path = require('node:path');
const { createAdb, launchApp } = require('../android-launcher');
const { ADB, SERIAL } = require('../components');

async function main() {
  const adb = createAdb(ADB, SERIAL);
  if (await adb(['shell', 'getprop', 'sys.boot_completed']).catch(() => '') !== '1') throw new Error('Open Noctive TV and wait for it to finish starting.');
  const config = {};
  for (const prop of ['ro.build.version.release', 'ro.product.cpu.abilist', 'ro.dalvik.vm.native.bridge']) {
    config[prop] = await adb(['shell', 'getprop', prop]);
  }
  config.pageSize = await adb(['shell', 'getconf', 'PAGE_SIZE']);
  const packages = (await adb(['shell', 'pm', 'list', 'packages', '-3'])).split(/\r?\n/)
    .map((line) => line.replace(/^package:/, '').trim()).filter(Boolean);
  const apps = [];
  for (const pkg of packages) {
    try {
      const result = await launchApp(adb, pkg);
      apps.push({ pkg, ...result });
      console.log(`OPENS: ${pkg}`);
    } catch (error) {
      apps.push({ pkg, opened: false, error: error.message, detail: error.detail || '' });
      console.log(`FAILS: ${pkg}\n${error.message}`);
    }
  }
  const directory = path.join(__dirname, '..', 'diagnostics');
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'launcher-check.json');
  fs.writeFileSync(file, JSON.stringify({ time: new Date().toISOString(), config, apps,
    limits: 'Checks the first 4 seconds after opening. Does not verify activation, accounts, or playback.' }, null, 2));
  console.log(`Report: ${file}`);
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
