import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createApp } from './server/app.mjs';

const dataDir = path.resolve(process.env.DATA_DIR ?? path.join(import.meta.dirname, 'data'));
const port = Number(process.env.PORT ?? 8470);
mkdirSync(dataDir, { recursive: true });
const keyFile = path.join(dataDir, 'admin-key.txt');
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(12).toString('base64url'));

const { server } = await createApp({ dataDir, adminKey: readFileSync(keyFile, 'utf8').trim(), httpsUrl: process.env.HTTPS_URL ?? '', lang: process.env.SITE_LANG ?? 'en', privacy: process.env.PRIVACY ?? 'balanced' });
server.listen(port, '0.0.0.0', () => console.log(`Search Together: http://localhost:${port}`));
