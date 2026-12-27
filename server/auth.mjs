import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const N = 2 ** 15, r = 8, p = 3; // OWASP recommendation, about 32 MB of memory per attempt
const key = (password, salt, o) => derive(password.normalize('NFKC'), salt, 32, { ...o, maxmem: 128 * o.N * o.r * 2 });

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return ['scrypt', N, r, p, salt.toString('base64url'), (await key(password, salt, { N, r, p })).toString('base64url')].join('$');
}

// Unknown accounts take just as long, so the response time does not reveal who is registered.
const NOBODY = await hashPassword(randomBytes(16).toString('hex'));
export async function checkPassword(password, stored) {
  const [, n, r1, p1, salt, hash] = (stored ?? NOBODY).split('$');
  const got = await key(password, Buffer.from(salt, 'base64url'), { N: Number(n), r: Number(r1), p: Number(p1) });
  return timingSafeEqual(got, Buffer.from(hash, 'base64url')) && !!stored;
}

// Only a short label is kept about a device, to recognise it in the list of signed-in devices.
export function deviceName(ua = '') {
  const find = (list) => list.find(([re]) => re.test(ua))?.[1];
  const os = find([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Macintosh/, 'Mac'], [/Linux/, 'Linux']]);
  const app = find([[/Edg/, 'Edge'], [/SamsungBrowser/, 'Samsung Internet'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]);
  return [os, app].filter(Boolean).join(' · ');
}
