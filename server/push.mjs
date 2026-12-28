// Sends notifications to phones and browsers. Nothing here knows about searches: see notify.mjs for who gets what.
// Browsers: Web Push (RFC 8291), encrypted for the browser, needs no account anywhere.
// Apps: Apple and Google only deliver for a registered developer, so these work once the operator has set the keys.
import { createCipheriv, createECDH, createPrivateKey, createSign, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';
import http2 from 'node:http2';

const b64 = (v) => Buffer.from(v).toString('base64url');
const jwt = (header, claims, signer) => { const s = `${b64(JSON.stringify(header))}.${b64(JSON.stringify(claims))}`; return `${s}.${b64(signer(s))}`; };
const es256 = (key) => (s) => sign('sha256', Buffer.from(s), { key, dsaEncoding: 'ieee-p1363' });
const TIMEOUT = 15_000;

// The address comes from the browser, so only the known push services may be called.
const SERVICES = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*notify\.windows\.com)$/;
export const isPushService = (s) => { if (typeof s !== 'string' || s.length > 1000 || !URL.canParse(s)) return false; const u = new URL(s); return u.protocol === 'https:' && !u.port && !u.username && SERVICES.test(u.hostname); };

export function newVapidKey() {
  return generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
}
export function encrypt(text, p256dh, auth, salt = randomBytes(16)) {
  const theirs = Buffer.from(p256dh, 'base64url'), mine = createECDH('prime256v1'), pub = mine.generateKeys();
  const hkdf = (key, s, info, n) => Buffer.from(hkdfSync('sha256', key, s, info, n));
  const ikm = hkdf(mine.computeSecret(theirs), Buffer.from(auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, pub]), 32);
  const c = createCipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const size = Buffer.alloc(4); size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([pub.length]), pub, c.update(text), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
}

// Every sender answers true, or false when the device is gone for good and must be forgotten.
function webSender(jwk, contact) {
  const key = createPrivateKey({ key: jwk, format: 'jwk' }), pub = b64(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
  return { info: pub, async send({ address, keys }, m) {
    const { p256dh, auth } = JSON.parse(keys);
    const token = jwt({ typ: 'JWT', alg: 'ES256' }, { aud: new URL(address).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact }, es256(key));
    const r = await fetch(address, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT), body: encrypt(JSON.stringify(m), p256dh, auth),
      headers: { Authorization: `vapid t=${token}, k=${pub}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(m.urgent ? 3600 : 86400), Urgency: m.urgent ? 'high' : 'normal' },
    });
    await r.arrayBuffer();
    if (r.status === 404 || r.status === 410) return false;
    if (!r.ok) throw new Error(`push service ${r.status}`);
    return true;
  } };
}

// The answers offered under a notification: the apps register them by this name.
const categoryOf = (m) => (m.with ? 'reply' : m.choices.map((x) => x.status).join('-'));

function appleSender({ key, keyId, team, topic }) {
  const links = new Map();
  let token = '', made = 0;
  const link = (host) => {
    let s = links.get(host);
    if (!s || s.closed || s.destroyed) {
      s = http2.connect(`https://${host}`);
      s.on('error', () => s.destroy()); s.setTimeout(10 * 60_000, () => s.close()); s.unref();
      links.set(host, s);
    }
    return s;
  };
  return { info: true, send({ address, keys }, m) {
    if (Date.now() - made > 40 * 60_000) { made = Date.now(); token = jwt({ alg: 'ES256', kid: keyId }, { iss: team, iat: Math.floor(made / 1000) }, es256(key)); }
    return new Promise((ok, no) => {
      const r = link(JSON.parse(keys).sandbox ? 'api.sandbox.push.apple.com' : 'api.push.apple.com').request({
        ':method': 'POST', ':path': `/3/device/${address}`, authorization: `bearer ${token}`, 'apns-topic': topic, 'apns-push-type': 'alert', 'apns-priority': '10',
        'apns-collapse-id': m.tag.slice(0, 64), 'apns-expiration': String(Math.floor(Date.now() / 1000) + (m.urgent ? 3600 : 86400)),
      });
      let status = 0, body = '';
      r.setTimeout(TIMEOUT, () => r.destroy(new Error('Apple did not answer')));
      r.on('response', (h) => { status = h[':status']; }).on('data', (d) => { body += d; }).on('error', no);
      r.on('end', () => (status === 200 ? ok(true) : status === 410 || /BadDeviceToken|DeviceTokenNotForTopic/.test(body) ? ok(false) : no(new Error(`Apple ${status} ${body.slice(0, 100)}`))));
      r.end(JSON.stringify({ aps: { alert: { title: m.title, body: m.body }, sound: 'default', 'thread-id': m.case ?? 'site', ...(m.order || m.with ? { category: categoryOf(m) } : {}) }, url: m.url, ...(m.order || m.with ? { case: m.case, order: m.order, with: m.with } : {}) }));
    });
  } };
}

function googleSender({ account, app }) {
  let token = '', until = 0;
  const access = async () => {
    if (Date.now() < until) return token;
    const t = Math.floor(Date.now() / 1000);
    const assertion = jwt({ alg: 'RS256', typ: 'JWT' }, { iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: t, exp: t + 3600 },
      (s) => createSign('RSA-SHA256').update(s).sign(account.private_key));
    const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(TIMEOUT), body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
    if (!r.ok) throw new Error(`Google sign-in ${r.status}`);
    const d = await r.json();
    until = Date.now() + (d.expires_in - 120) * 1000;
    return (token = d.access_token);
  };
  return { info: app, async send({ address, keys }, m) {
    // Android only shows buttons on notifications that the app makes itself, so an app that can do that gets the bare facts.
    const can = JSON.parse(keys), own = (m.order && can.actions) || (m.with && can.reply), android = { priority: m.urgent ? 'HIGH' : 'NORMAL', ttl: m.urgent ? '3600s' : '86400s' };
    const how = own ? { data: { url: m.url, title: m.title, body: m.body, tag: m.tag, case: m.case, ...(m.order ? { order: m.order } : { with: m.with }), category: categoryOf(m) }, android }
      : { notification: { title: m.title, body: m.body }, data: { url: m.url }, android: { ...android, notification: { channel_id: m.urgent ? 'urgent' : 'news', tag: m.tag } } };
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
      method: 'POST', signal: AbortSignal.timeout(TIMEOUT), headers: { Authorization: `Bearer ${await access()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { token: address, ...how } }),
    });
    const body = await r.text();
    if (r.status === 404 || /UNREGISTERED/.test(body)) return false;
    if (!r.ok) throw new Error(`Google ${r.status}`);
    return true;
  } };
}

// `info` is public: what a browser or app has to know to sign up.
export function createPusher({ vapid, contact, apple, google }) {
  const senders = { web: webSender(vapid, contact), ...(apple && { ios: appleSender(apple) }), ...(google && { android: googleSender(google) }) };
  return { info: Object.fromEntries(Object.entries(senders).map(([k, s]) => [k, s.info])), send: (device, m) => senders[device.kind]?.send(device, m) ?? Promise.resolve(true) };
}
