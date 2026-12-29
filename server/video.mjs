// MP4 and MOV files are boxes in boxes. Nothing is decoded: only what could tell where it was filmed, or with which device, is wiped in place.
const boxes = function* (b, from, to) {
  for (let at = from; at + 8 <= to;) {
    let size = b.readUInt32BE(at), head = 8;
    if (size === 1 && at + 16 <= to) { size = Number(b.readBigUInt64BE(at + 8)); head = 16; } else if (size === 0) size = to - at;
    if (size < head || at + size > to) throw new Error('broken');
    yield { type: b.toString('latin1', at + 4, at + 8), at, body: at + head, end: at + size };
    at += size;
  }
};
const wipe = (b, x) => { b.write('free', x.at + 4, 'latin1'); b.fill(0, x.body, x.end); };
const inside = (b, x, ...path) => path.reduce((y, type) => y && [...boxes(b, y.body, y.end)].find((z) => z.type === type), x);

// A track that is neither picture nor sound can hold the place second by second. Its data lies between the pictures.
function wipeTrack(b, trak) {
  const table = inside(b, trak, 'mdia', 'minf', 'stbl');
  if (table) {
    const get = (type) => inside(b, table, type), stsz = get('stsz'), stsc = get('stsc'), near = get('stco'), far = get('co64'), co = near ?? far;
    if (stsz && stsc && co) {
      const same = b.readUInt32BE(stsz.body + 4), chunks = b.readUInt32BE(co.body + 4), runs = b.readUInt32BE(stsc.body + 4), count = b.readUInt32BE(stsz.body + 8);
      if (chunks * 4 > b.length || runs * 12 > b.length || (!same && count * 4 > b.length)) throw new Error('broken');
      for (let c = 0, r = 0, s = 0; c < chunks && s < count; c++) {
        while (r + 1 < runs && b.readUInt32BE(stsc.body + 8 + (r + 1) * 12) <= c + 1) r++;
        let size = 0;
        for (let n = b.readUInt32BE(stsc.body + 12 + r * 12); n > 0 && s < count; n--, s++) size += same || b.readUInt32BE(stsz.body + 12 + s * 4);
        const at = near ? b.readUInt32BE(co.body + 8 + c * 4) : Number(b.readBigUInt64BE(co.body + 8 + c * 8));
        if (at < b.length) b.fill(0, at, Math.min(b.length, at + size));
      }
    }
  }
  wipe(b, trak);
}
function clean(b, x) {
  for (const y of [...boxes(b, x.body, x.end)]) {
    if (['udta', 'meta', 'uuid'].includes(y.type)) wipe(b, y);
    else if (y.type === 'trak') {
      const hdlr = inside(b, y, 'mdia', 'hdlr');
      if (hdlr && ['vide', 'soun'].includes(b.toString('latin1', hdlr.body + 8, hdlr.body + 12))) clean(b, y); else wipeTrack(b, y);
    } else if (y.type === 'mdia' || y.type === 'minf') clean(b, y);
  }
}

/** Seconds of a video, whose hidden data is gone afterwards. null: not a video that can be played. */
export function tidyVideo(b) {
  try {
    if (b.toString('latin1', 4, 8) !== 'ftyp') return null;
    const all = [...boxes(b, 0, b.length)], moov = all.find((x) => x.type === 'moov'), mvhd = moov && inside(b, moov, 'mvhd');
    if (!mvhd || !all.some((x) => x.type === 'mdat')) return null;
    if (![...boxes(b, moov.body, moov.end)].some((x) => x.type === 'trak' && b.toString('latin1', (inside(b, x, 'mdia', 'hdlr')?.body ?? 0) + 8, (inside(b, x, 'mdia', 'hdlr')?.body ?? 0) + 12) === 'vide')) return null;
    const long = b[mvhd.body] === 1, scale = b.readUInt32BE(mvhd.body + (long ? 20 : 12)), length = long ? Number(b.readBigUInt64BE(mvhd.body + 24)) : b.readUInt32BE(mvhd.body + 16);
    for (const x of all) if (!['ftyp', 'moov', 'mdat', 'free', 'skip', 'wide', 'moof', 'sidx', 'mfra', 'styp'].includes(x.type)) wipe(b, x);
    clean(b, moov);
    return scale ? length / scale : null;
  } catch { return null; }
}
