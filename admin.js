// Changes to Windows that need administrator rights: made only when they are needed, and Windows always asks first.
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const exec = (file, args) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true }, (error, out) => resolve({ code: error ? error.code ?? 1 : 0, out: String(out) }));
});

// The script travels encoded to stay clear of quoting trouble. Returns its exit code, or 1 if the person says no.
async function runAsAdmin(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const { code } = await exec('powershell', ['-NoProfile', '-Command', '$ErrorActionPreference = "Stop"; '
    + `exit (Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile -EncodedCommand ${encoded}').ExitCode`]);
  return code;
}

// When casting, the other device reads the video from this PC, and Windows blocks incoming traffic: this allows it, only from
// the local network. With port (a watch party over the internet) it also opens that port, and only that one, to any address.
// The name carries a fingerprint of the path, to tell whether the rule is for this program without reading translated text.
const psText = (s) => `'${s.replace(/'/g, "''")}'`;
function firewallRule(program, port) {
  const tag = crypto.createHash('sha1').update(program.toLowerCase()).digest('hex').slice(0, 6);
  const name = port ? `Noctive TV (watch party ${tag})` : `Noctive TV (casting ${tag})`;
  const scope = port ? `-Protocol TCP -LocalPort ${Number(port)} -RemoteAddress Any` : '-RemoteAddress LocalSubnet';
  // It first removes this program's blocks: turning down the Windows prompt leaves one, and a block beats any permission.
  // The other allow rule (home network or watch party) stays.
  return { name, script: `Get-NetFirewallApplicationFilter -Program ${psText(program)} -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object Action -eq 'Block' | Remove-NetFirewallRule; `
    + `Remove-NetFirewallRule -DisplayName ${psText(name)} -ErrorAction SilentlyContinue; `
    + `New-NetFirewallRule -DisplayName ${psText(name)} -Direction Inbound -Action Allow -Profile Any ${scope} -Program ${psText(program)}` };
}
async function allowInFirewall(program, port) {
  const { name, script } = firewallRule(program, port);
  const { code } = await exec('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${name}`]);
  if (code !== 0) await runAsAdmin(script);
}

// 0 = done; 3010 = done, but the PC has to restart
const enableVirtualization = () => runAsAdmin('dism /online /enable-feature /featurename:HypervisorPlatform /all /norestart; exit $LASTEXITCODE');

module.exports = { firewallRule, allowInFirewall, enableVirtualization };
