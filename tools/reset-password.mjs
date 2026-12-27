// For sites without e-mail: prints a link with which somebody can choose a new password. Valid for an hour, works once.
// Make sure you really talk to the owner of the account. Usage: node tools/reset-password.mjs <e-mail address>
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { openDb } from '../server/db.mjs';

const email = process.argv[2]?.toLowerCase();
const db = openDb(path.join(process.env.DATA_DIR ?? path.join(import.meta.dirname, '../data'), 'db.sqlite'));
const user = email && db.get('SELECT id FROM users WHERE email=?', email);
if (!user) { console.error('No account with this address'); process.exitCode = 1; } else {
  const code = randomBytes(18).toString('base64url');
  db.insert('links', { code: createHash('sha256').update(code).digest('hex'), kind: 'reset', user_id: user.id, email: null, t: Date.now(), expires: Date.now() + 3600_000 });
  console.log(`${process.env.HTTPS_URL ?? 'http://localhost:8470'}/join/${code}`);
}
db.close();
