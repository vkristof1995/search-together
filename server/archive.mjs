// Backup of one search as evidence: a ZIP with a readable report, the raw data, the GPS tracks and every photo.
// Written synchronously, so a search can be saved and closed in one step, with nothing arriving in between.
import { dangerOf, labelOf, SOURCES } from './traits.mjs';
import { createHash } from 'node:crypto';
import { closeSync, openSync, writeSync } from 'node:fs';
import { crc32, deflateRawSync } from 'node:zlib';
import { GRID } from '../public/geo.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export class Zip {
  constructor(file, at) {
    this.fd = openSync(file, 'wx'); this.size = 0; this.hash = createHash('sha256'); this.dir = []; this.sums = [];
    const d = new Date(at);
    this.time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    this.date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  }
  write(buf) { for (let i = 0; i < buf.length;) i += writeSync(this.fd, buf, i); this.hash.update(buf); this.size += buf.length; }
  add(name, content) {
    const raw = Buffer.from(content), file = Buffer.from(name), packed = /\.(jpg|png|webp)$/.test(name) ? raw : deflateRawSync(raw), at = this.size;
    if (at + packed.length > 0xf0000000 || this.dir.length > 65_000) throw new Error('Too much data for one backup');
    const info = Buffer.alloc(26); // the part that is the same in both headers
    info.writeUInt16LE(20, 0); info.writeUInt16LE(0x800, 2); info.writeUInt16LE(packed === raw ? 0 : 8, 4); info.writeUInt16LE(this.time, 6); info.writeUInt16LE(this.date, 8);
    info.writeUInt32LE(crc32(raw), 10); info.writeUInt32LE(packed.length, 14); info.writeUInt32LE(raw.length, 18); info.writeUInt16LE(file.length, 22);
    this.write(Buffer.concat([Buffer.from('PK\x03\x04'), info, file])); this.write(packed);
    const rest = Buffer.alloc(14); rest.writeUInt32LE(at, 10);
    this.dir.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), info, rest.subarray(0, 14), file]));
    this.sums.push(`${createHash('sha256').update(raw).digest('hex')}  ${name}`);
  }
  // The comment at the very end proves later that a saved copy is complete.
  finish(comment) {
    const dir = Buffer.concat(this.dir), note = Buffer.from(comment), end = Buffer.alloc(22);
    end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(this.dir.length, 8); end.writeUInt16LE(this.dir.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(this.size, 16); end.writeUInt16LE(note.length, 20);
    this.write(dir); this.write(Buffer.concat([end, note]));
    this.close();
    return { size: this.size, sha256: this.hash.digest('hex') };
  }
  close() { if (this.fd !== null) closeSync(this.fd); this.fd = null; }
}

// Everything stored about the search. Anonymous helpers stay anonymous here too.
const withFacts = (c) => ({ ...c, facts: JSON.parse(c.facts) });
export function collect(db, cid) {
  const rows = (table, order = 't') => db.all(`SELECT * FROM ${table} WHERE case_id=? ORDER BY ${order}`, cid).map(({ case_id, ...r }) => r);
  const d = {
    case: withFacts(db.get('SELECT * FROM cases WHERE id=?', cid)), roles: rows('roles', 'role'), reports: rows('pins'), messages: rows('messages'), private_messages: rows('direct'), offers: rows('offers'), needs: rows('needs'), requests: rows('orders'),
    areas: rows('areas'), zones: rows('zones'), grounds: rows('grounds'), cleared: rows('cleared'), tasks: rows('tasks'), contacts: rows('resources'), log: rows('log', 'id'),
    tracks: rows('sessions', 'started').map((s) => ({ ...s, points: db.all('SELECT t,lat,lng,acc FROM points WHERE session_id=? ORDER BY t', s.id) })),
    covered_grid: GRID, covered_cells: db.all('SELECT x,y,passes,t FROM cells WHERE case_id=?', cid),
  };
  const ids = new Set([...d.roles, ...d.reports, ...d.messages, ...d.private_messages, ...d.offers, ...d.needs, ...d.requests, ...d.areas, ...d.grounds, ...d.tasks, ...d.log, ...d.tracks].flatMap((r) => [r.user_id, r.target_id, r.with_id]).filter(Boolean));
  d.people = [...ids].map((u) => db.get('SELECT id,name,phone FROM people WHERE id=?', u)).filter(Boolean);
  return d;
}
export const factPhotos = (c) => (typeof c.facts === 'string' ? JSON.parse(c.facts) : c.facts).map((x) => x.photo).filter(Boolean);
/** What came after a report: `[{ file, once }]` */
export const filesOf = (pin) => JSON.parse(pin.files ?? '[]').map((x) => x.file);
export const photosOf = (db, c) => [...new Set([c.photo, ...factPhotos(c), ...db.all('SELECT photo FROM pins WHERE case_id=? UNION SELECT photo FROM messages WHERE case_id=?', c.id, c.id).map((r) => r.photo), ...db.all('SELECT files FROM pins WHERE case_id=? AND files IS NOT NULL', c.id).flatMap(filesOf)].filter(Boolean))];

export function report(d, { t, lang, by, at }) {
  const names = new Map(d.people.map((p) => [p.id, p.name.replace(/^Anonymous /, `${t('Anonymous')} `)])), who = (id) => names.get(id) ?? '';
  const time = (v) => (v ? new Date(v).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'medium' }) : '');
  const place = (r) => (r.lat === null || r.lat === undefined ? '' : `${r.lat.toFixed(6)}, ${r.lng.toFixed(6)}`);
  const pic = (f) => (f?.endsWith('.mp4') ? { html: `<video controls preload="metadata" src="photos/${esc(f)}"></video>` } : f ? { html: `<a href="photos/${esc(f)}"><img src="photos/${esc(f)}" alt=""></a>` } : '');
  const table = (title, list, cols) => (list.length ? `<h2>${esc(title)} (${list.length})</h2><table>${list.map((r) => `<tr>${cols.map((c) => { const v = c(r); return `<td>${v?.html ?? esc(v)}</td>`; }).join('')}</tr>`).join('')}</table>` : '');
  const c = d.case, fact = (k, v) => (v || v === 0 ? `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>` : '');
  const claim = (r) => [r.status === 'open' ? '' : r.status === 'done' ? t('Done') : t('Taken'), who(r.user_id)].filter(Boolean).join(': ');
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><title>${esc(c.name)}</title><style>body{font:15px/1.5 system-ui,sans-serif;max-width:1000px;margin:40px auto;padding:0 20px;color:#1d1d1f}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:7px 10px 7px 0;text-align:left;vertical-align:top;white-space:pre-line}h2{margin-top:36px}img,video{max-width:220px;max-height:220px;border-radius:8px}</style>
<h1>${esc(c.name)}</h1><p>${esc(t('Backup made by {name}, {when} ({zone})', { name: by, when: time(at), zone: Intl.DateTimeFormat().resolvedOptions().timeZone }))}</p>${pic(c.photo).html ?? ''}
<h2>${esc(t('Details'))}</h2><table>${fact(t('Last seen'), `${time(c.seen_at)}\n${c.seen_place}\n${c.seen_lat}, ${c.seen_lng}`)}${fact(t('Age'), c.age)}${fact(t('Clothing'), c.clothing)}${fact(t('Description'), c.description)}${fact(t('What one has to know about them'), JSON.parse(c.traits).map((x) => t(labelOf(x))).join(', '))}${fact(t('Danger to others'), dangerOf(c).is.length ? `${dangerOf(c).is.map((x) => t(labelOf(x))).join(', ')} (${t(SOURCES[dangerOf(c).by])})` : '')}${fact(t('Health'), c.health)}${fact(t('Police case number'), c.police_ref)}${fact(t('Announcement'), c.notice)}${fact(t('Outcome'), { alive: t('Found alive'), dead: t('Found, not alive') }[c.outcome])}</table>
${table(t('Other details'), c.facts, [(r) => r.label, (r) => r.value, (r) => pic(r.photo), (r) => (r.staff ? t('Only the team sees it') : '')])}
${table(t('Team'), d.roles, [(r) => who(r.user_id), (r) => r.role, (r) => d.people.find((p) => p.id === r.user_id)?.phone])}
${table(t('Reports'), d.reports, [(r) => time(r.t), (r) => who(r.user_id), (r) => [r.type, r.state, r.status].filter(Boolean).join(' · '), (r) => r.text, place, (r) => ({ html: [r.photo, ...filesOf(r)].map((f) => pic(f).html ?? '').join(' ') })])}
${table(t('Tracks'), d.tracks, [(r) => `${time(r.started)} – ${time(r.ended)}`, (r) => who(r.user_id), (r) => r.mode, (r) => t('{n} people', { n: r.people }), (r) => `${Math.round(r.meters)} m`])}
${table(t('Searched without the app'), d.grounds, [(r) => time(r.t), (r) => who(r.user_id), (r) => r.note, (r) => t('{n} people', { n: r.people }), (r) => r.status])}
${table(t('Search an area'), d.areas, [(r) => time(r.t), (r) => r.name, claim])}
${table(t('Marked on the map'), d.zones, [(r) => time(r.t), (r) => t({ danger: 'Danger', closed: 'No entry', likely: 'Probably here', base: 'Meeting point' }[r.kind]), (r) => r.name, (r) => r.note])}
${table(t('Tasks'), d.tasks, [(r) => time(r.t), (r) => r.text, claim])}
${table(t('Offers of help'), d.offers, [(r) => time(r.t), (r) => who(r.user_id), (r) => r.text, (r) => r.phone, place])}
${table(t('Needed by the team'), d.needs, [(r) => time(r.t), (r) => t(r.kind), (r) => r.text, (r) => r.status, place, (r) => d.requests.filter((o) => o.need_id === r.id).map((o) => `${who(o.user_id)}: ${o.status}`).join('\n')])}
${table(t('Contacts'), d.contacts, [(r) => r.title, (r) => r.value])}
${table(t('Chat'), d.messages, [(r) => time(r.t), (r) => who(r.user_id), (r) => (r.staff ? `(${t('Team')}) ` : '') + r.text, place, (r) => pic(r.photo)])}
${table(t('Private messages'), d.private_messages, [(r) => time(r.t), (r) => (r.team ? `${who(r.user_id)} (${t('Team')}) → ${who(r.with_id)}` : who(r.user_id)), (r) => r.text])}
${table(t('Log'), d.log, [(r) => time(r.t), (r) => who(r.user_id), (r) => t(r.text, { detail: r.detail }), (r) => who(r.target_id)])}
</html>`;
}
