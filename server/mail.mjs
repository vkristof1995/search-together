// A small SMTP client: one plain text message to one person.
// smtps://user:password@host:465 is encrypted from the start, smtp://user:password@host:587 switches with STARTTLS.
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import tls from 'node:tls';

const b64 = (s) => Buffer.from(s).toString('base64');
const encoded = (s) => `=?UTF-8?B?${b64(s)}?=`;

export function createMailer(smtpUrl, from) {
  const u = new URL(smtpUrl), secure = u.protocol === 'smtps:', host = u.hostname;
  if (!secure && u.protocol !== 'smtp:') throw new Error('SMTP_URL must start with smtps:// or smtp://');
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(from ?? '')) throw new Error('MAIL_FROM must be an e-mail address');
  const local = ['localhost', '127.0.0.1'].includes(host), port = Number(u.port) || (secure ? 465 : 587);

  return async function send({ to, subject, text }) {
    let socket = secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    let buf = '', wake = () => {}, failure = null;
    const listen = () => {
      socket.setTimeout(20_000, () => socket.destroy(new Error('SMTP timeout')));
      socket.on('data', (d) => { buf += d; wake(); });
      socket.on('error', (e) => { failure = e; wake(); });
      socket.on('close', () => { failure ??= new Error('SMTP connection closed'); wake(); });
    };
    listen();
    const reply = async (want) => {
      while (true) {
        const m = /^(?:\d{3}-.*\r\n)*(\d{3}) .*\r\n/.exec(buf);
        if (m) {
          buf = buf.slice(m[0].length);
          if (!m[1].startsWith(want)) throw new Error(`SMTP: ${m[0].trim()}`);
          return m[0];
        }
        if (failure) throw failure;
        await new Promise((ok) => { wake = ok; });
      }
    };
    const say = (line, want) => { socket.write(`${line}\r\n`); return reply(want); };
    try {
      await reply('2');
      let features = await say(`EHLO ${os.hostname().replace(/[^\w.-]/g, '') || 'localhost'}`, '2');
      if (!secure && /STARTTLS/i.test(features)) {
        await say('STARTTLS', '2');
        socket.removeAllListeners();
        buf = '';
        socket = tls.connect({ socket, servername: host });
        listen();
        features = await say('EHLO localhost', '2');
      } else if (!secure && !local) throw new Error('The mail server offers no encryption');
      if (u.username) await say(`AUTH PLAIN ${b64(`\0${decodeURIComponent(u.username)}\0${decodeURIComponent(u.password)}`)}`, '2');
      await say(`MAIL FROM:<${from}>`, '2');
      await say(`RCPT TO:<${to}>`, '2');
      await say('DATA', '3');
      const body = b64(text).replace(/.{76}/g, '$&\r\n');
      await say([`From: ${encoded('Search Together')} <${from}>`, `To: <${to}>`, `Subject: ${encoded(subject)}`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
        `Message-ID: <${randomUUID()}@${from.split('@')[1]}>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', body, '.'].join('\r\n'), '2');
      socket.write('QUIT\r\n');
    } finally { socket.end(); }
  };
}
