// Volume boost: for things recorded so quietly that you can barely hear them with every volume control all the way up. The work
// is done by android/Volume.java, which keeps running on Android and takes each change through its standard input.
const { t } = require('./i18n');

const MAX_DB = 20; // the slider's own limit (index.html); every 10 dB sounds about twice as loud
const CODE = '/data/local/tmp/noctivetv-volume.apk';

// opts: { adb, adbSpawn, apk }. Returns the function that sets the decibels; 0 is the normal sound.
function createBooster({ adb, adbSpawn, apk }) {
  let running = null; // promise of the process, while there is one
  async function start() {
    await adb(['push', apk, CODE]);
    const proc = adbSpawn(['shell', `CLASSPATH=${CODE}`, 'app_process', '/', 'noctivetv.nokeyboard.Volume']);
    let detail = '';
    proc.stderr.on('data', (d) => { detail += d; });
    proc.stdin.on('error', () => {}); // Android shut down just as a change was on its way
    return new Promise((resolve, reject) => {
      proc.stdout.once('data', () => resolve(proc));
      proc.once('exit', () => {
        running = null; // the next change starts it again
        reject(new Error(`${t('Android wouldn’t let the sound be boosted.')} ${detail.split('\n')[0]}`.trim()));
      });
    });
  }
  return async (db) => {
    if (!(db >= 0 && db <= MAX_DB)) throw new Error('Invalid volume');
    if (!db && !running) return; // nothing runs until it is used
    running ??= start().catch((error) => { running = null; throw error; });
    (await running).stdin.write(`${Math.round(db * 100)}\n`);
  };
}

module.exports = { createBooster };
