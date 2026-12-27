// For testing on phones in your own network: makes a https certificate for a local address, and a profile that makes
// phones trust it. The key of the certificate authority is destroyed right after use, so the profile can never be
// used to fake any other website. Needs openssl. Usage: node tools/lan-cert.mjs 192.168.1.10
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ip = process.argv[2];
if (!isIP(ip)) { console.error('Usage: node tools/lan-cert.mjs <IP address of this computer>'); process.exit(1); }
const out = path.join(process.env.DATA_DIR ?? path.join(import.meta.dirname, '../data'), 'tls');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'lan-cert-'));
const ssl = (...args) => execFileSync('openssl', args, { cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'] });
try {
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(tmp, 'ca.cnf'), `[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=Search Together test (${ip})\n[v3]\nbasicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign\nsubjectKeyIdentifier=hash\n`);
  writeFileSync(path.join(tmp, 'leaf.cnf'), `[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=${ip}\n`);
  writeFileSync(path.join(tmp, 'leaf.ext'), `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:${ip}\nauthorityKeyIdentifier=keyid\n`);
  const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'];
  ssl('req', '-x509', ...key, '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '800', '-config', 'ca.cnf');
  ssl('req', ...key, '-keyout', 'key.pem', '-out', 'leaf.csr', '-config', 'leaf.cnf');
  ssl('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-set_serial', `0x${randomUUID().replaceAll('-', '').slice(0, 16)}`, '-days', '800', '-extfile', 'leaf.ext', '-out', 'cert.pem');
  ssl('x509', '-in', 'ca.pem', '-outform', 'DER', '-out', 'ca.crt');
  for (const f of ['key.pem', 'cert.pem', 'ca.crt']) writeFileSync(path.join(out, f), readFileSync(path.join(tmp, f)), { mode: 0o600 });
  const uuid = [randomUUID(), randomUUID()].map((s) => s.toUpperCase());
  const dict = (type, id, name, extra) => `<dict><key>PayloadType</key><string>${type}</string><key>PayloadVersion</key><integer>1</integer><key>PayloadIdentifier</key><string>${id}</string><key>PayloadUUID</key><string>${uuid.pop()}</string><key>PayloadDisplayName</key><string>${name}</string>${extra}</dict>`;
  const cert = dict('com.apple.security.root', 'search-together.test.ca', 'Search Together test', `<key>PayloadCertificateFileName</key><string>ca.crt</string><key>PayloadContent</key><data>${readFileSync(path.join(tmp, 'ca.crt')).toString('base64')}</data>`);
  writeFileSync(path.join(out, 'phone.mobileconfig'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${dict('Configuration', 'search-together.test', 'Search Together test', `<key>PayloadDescription</key><string>Lets this phone open https://${ip}. Its signing key was destroyed, so it cannot vouch for any other site.</string><key>PayloadContent</key><array>${cert}</array>`)}</plist>\n`);
  console.log(`Done: ${out}\nRestart the server. Phones: open http://${ip}:<PORT>/phone and follow the steps.`);
} finally { rmSync(tmp, { recursive: true, force: true }); }
