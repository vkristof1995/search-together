import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { createApp } from './server/app.mjs';
import { createMailer } from './server/mail.mjs';
import { createPusher, newVapidKey } from './server/push.mjs';

const dataDir = path.resolve(process.env.DATA_DIR ?? path.join(import.meta.dirname, 'data'));
const port = Number(process.env.PORT ?? 8470);
mkdirSync(dataDir, { recursive: true });
const keyFile = path.join(dataDir, 'admin-key.txt');
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(12).toString('base64url'));

// Notifications. Browsers need only this key, made once; the apps need the operator's keys from Apple and Google.
const env = process.env, vapidFile = path.join(dataDir, 'vapid.json'), json = (f) => JSON.parse(readFileSync(f, 'utf8'));
if (!existsSync(vapidFile)) writeFileSync(vapidFile, JSON.stringify(newVapidKey()), { mode: 0o600 });
const pusher = createPusher({
  vapid: json(vapidFile), contact: env.OPERATOR_EMAIL ? `mailto:${env.OPERATOR_EMAIL}` : env.HTTPS_URL || 'mailto:admin@example.com',
  apple: env.APNS_KEY_FILE ? { key: readFileSync(env.APNS_KEY_FILE, 'utf8'), keyId: env.APNS_KEY_ID, team: env.APNS_TEAM_ID, topic: env.APNS_TOPIC } : null,
  google: env.FCM_KEY_FILE ? { account: json(env.FCM_KEY_FILE), app: { projectId: env.FCM_PROJECT_ID, appId: env.FCM_APP_ID, apiKey: env.FCM_API_KEY, senderId: env.FCM_SENDER_ID } } : null,
});

// Local https for testing on phones, if tools/lan-cert.mjs has been run.
const tls = path.join(dataDir, 'tls'), lan = existsSync(path.join(tls, 'cert.pem')) ? { port: Number(process.env.LAN_HTTPS_PORT ?? port + 2), dir: tls } : null;
const { server } = await createApp({ operator: { name: process.env.OPERATOR ?? '', email: process.env.OPERATOR_EMAIL ?? '', hosting: process.env.HOSTING ?? '' }, backups: true, pusher, lan, dataDir, adminKey: readFileSync(keyFile, 'utf8').trim(), httpsUrl: (process.env.HTTPS_URL ?? '').replace(/\/$/, ''), mail: process.env.SMTP_URL ? createMailer(process.env.SMTP_URL, process.env.MAIL_FROM) : null, lang: process.env.SITE_LANG ?? 'en', privacy: process.env.PRIVACY ?? 'balanced' });
server.listen(port, '0.0.0.0', () => console.log(`Search Together: http://localhost:${port}`));
if (lan) {
  https.createServer({ key: readFileSync(path.join(tls, 'key.pem')), cert: readFileSync(path.join(tls, 'cert.pem')) }, server.listeners('request')[0])
    .listen(lan.port, '0.0.0.0', () => console.log(`Local https: port ${lan.port}`));
}
