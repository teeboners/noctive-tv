// A watch party over your own internet: the home's public IP address and the port opened on the router with UPnP, if it allows it.
// Without UPnP (turned off or missing), the port is opened by hand in the router's settings, and the TV says which one.
const dgram = require('node:dgram');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { t } = require('./i18n');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const DESCRIPTION = 'Noctive TV';
const LEASE = 7200; // s: if the TV closes abruptly, the router closes it by itself within 2 h

// The home's address on the internet, from a service that just sends it back: the router does not always know it.
async function publicIp() {
  const text = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(6000) }).then((r) => r.text(), () => '');
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(text.trim())) throw new Error(t('Couldn’t find out your public IP address. Check your internet connection.'));
  return text.trim();
}

// The home router, for the instructions on opening the port by hand
const defaultGateway = () => new Promise((resolve) => execFile('powershell', ['-NoProfile', '-Command',
  '(Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object RouteMetric | Select-Object -First 1).NextHop'],
{ windowsHide: true }, (error, out) => resolve(error ? null : String(out).trim() || null)));

// ---- UPnP ----

const SEARCH = Buffer.from(['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 2',
  'ST: urn:schemas-upnp-org:device:InternetGatewayDevice:1', '', ''].join('\r\n'));
const locationOf = (msg) => String(msg).match(/^location:\s*(\S+)/im)?.[1] ?? null;

// Asks for the router on each of the PC's networks. Returns where its description is and this PC's IP on that network, or null.
async function findRouter(wait = 2500) {
  let found = null;
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i.family === 'IPv4' && !i.internal);
  const sockets = ips.map(({ address }) => {
    const s = dgram.createSocket('udp4');
    s.on('error', () => {}).on('message', (msg) => { if (!found && locationOf(msg)) found = { location: locationOf(msg), local: address }; });
    s.bind(0, address, () => {
      try { s.setMulticastInterface(address); s.send(SEARCH, 1900, '239.255.255.250'); } catch { /* virtual network without multicast */ }
    });
    return s;
  });
  for (let waited = 0; !found && waited < wait; waited += 100) await sleep(100);
  for (const s of sockets) s.close();
  return found;
}

// In the router's description: the service that runs the internet connection, and the address to talk to it
async function gateway(location) {
  const xml = await fetch(location, { signal: AbortSignal.timeout(4000) }).then((r) => r.text());
  const service = [...xml.matchAll(/<service>([\s\S]*?)<\/service>/g)].map((m) => m[1]).find((s) => /:WAN(IP|PPP)Connection:\d/.test(s));
  const tag = (text, name) => text?.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`))?.[1];
  if (!tag(service, 'controlURL')) return null;
  return { type: tag(service, 'serviceType'), control: new URL(tag(service, 'controlURL'), tag(xml, 'URLBase') || location).href };
}

async function soap({ type, control }, action, args = {}) {
  const params = Object.entries(args).map(([key, value]) => `<${key}>${value}</${key}>`).join('');
  const res = await fetch(control, {
    method: 'POST', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${type}#${action}"` },
    body: '<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">'
      + `<s:Body><u:${action} xmlns:u="${type}">${params}</u:${action}></s:Body></s:Envelope>`,
  });
  const text = await res.text();
  if (res.ok) return text;
  const code = Number(text.match(/<errorCode>\s*(\d+)/)?.[1]);
  throw Object.assign(new Error(t('The router didn’t open the port ({reason}).', { reason: text.match(/<errorDescription>\s*([^<]*)/)?.[1] ?? res.status })), { code });
}

// Opens the router's TCP port toward this PC. Null if the router has no UPnP; if it does and refuses, throws the reason.
// Returns { external: the IP the router thinks it has on the internet, close() }.
async function openPort(port, found = findRouter()) {
  const router = await found;
  const service = router && await gateway(router.location).catch(() => null);
  if (!service) return null;
  const mapping = { NewRemoteHost: '', NewExternalPort: port, NewProtocol: 'TCP' };
  let lease = LEASE;
  const add = () => soap(service, 'AddPortMapping', { ...mapping, NewInternalPort: port, NewInternalClient: router.local,
    NewEnabled: 1, NewPortMappingDescription: DESCRIPTION, NewLeaseDuration: lease });
  try {
    await add();
  } catch (error) {
    if (error.code === 725) { // this router only opens it with no time limit
      lease = 0;
      await add();
    } else if (error.code === 718) { // already open: if it is from an earlier party on this TV (under another IP), replace it
      const entry = await soap(service, 'GetSpecificPortMappingEntry', mapping).catch(() => '');
      if (!entry.includes(`<NewPortMappingDescription>${DESCRIPTION}<`)) throw new Error(t('Another device on your network is already using port {port} on the router.', { port }));
      await soap(service, 'DeletePortMapping', mapping);
      await add();
    } else throw error;
  }
  const external = (await soap(service, 'GetExternalIPAddress').catch(() => '')).match(/<NewExternalIPAddress>\s*([\d.]+)/)?.[1] ?? null;
  const renew = lease && setInterval(() => add().catch(() => {}), lease * 500); // halfway through the lease
  return { external, close() { clearInterval(renew); return soap(service, 'DeletePortMapping', mapping).catch(() => {}); } };
}

module.exports = { publicIp, defaultGateway, locationOf, gateway, openPort };
