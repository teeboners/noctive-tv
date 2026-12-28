const test = require('node:test');
const assert = require('node:assert/strict');
const { firewallRule } = require('./admin');

test('the firewall rule covers only this program and only the local network', () => {
  const { name, script } = firewallRule("C:\\Users\\O'Brien\\Noctive TV.exe");
  assert.match(name, /^Noctive TV \(casting [0-9a-f]{6}\)$/);
  assert.ok(script.includes("-Program 'C:\\Users\\O''Brien\\Noctive TV.exe'"), 'quotes in the path are escaped');
  assert.match(script, /-Direction Inbound -Action Allow .*-RemoteAddress LocalSubnet/);
  assert.equal(firewallRule('C:\\A.exe').name, firewallRule('c:\\a.EXE').name);
  assert.notEqual(firewallRule('C:\\A.exe').name, firewallRule('C:\\B.exe').name);
});

test('a watch party over the internet opens only its port to any address, and neither rule removes the other', () => {
  const home = firewallRule('C:\\A.exe'), room = firewallRule('C:\\A.exe', 8098);
  assert.match(room.name, /^Noctive TV \(watch party [0-9a-f]{6}\)$/);
  assert.notEqual(room.name, home.name);
  assert.match(room.script, /-Direction Inbound -Action Allow -Profile Any -Protocol TCP -LocalPort 8098 -RemoteAddress Any -Program 'C:\\A\.exe'$/);
  // the only things removed are the blocks Windows leaves when its prompt is turned down, and the rule with the same name
  for (const { name, script } of [home, room]) {
    assert.match(script, /Get-NetFirewallRule \| Where-Object Action -eq 'Block' \| Remove-NetFirewallRule; /);
    assert.ok(script.includes(`Remove-NetFirewallRule -DisplayName '${name}' -ErrorAction SilentlyContinue; `));
  }
});
