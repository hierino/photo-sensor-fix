/*
 * Just enough ZIP for photos: read entries one at a time (so a huge zip is never unpacked whole),
 * and pack the results without recompressing them.
 */
'use strict';
const Zip = (() => {
  /* CRC-32, eight bytes at a time: T[k] is what a byte does when k more bytes follow it. */
  const T = [Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; })];
  for (let k = 1; k < 8; k++) T[k] = T[k - 1].map(c => c >>> 8 ^ T[0][c & 255]);
  const [T0, T1, T2, T3, T4, T5, T6, T7] = T;
  const crc = b => {
    let c = -1, i = 0;
    for (const end = b.length - 7; i < end; i += 8) {
      c ^= b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24;
      c = T7[c & 255] ^ T6[c >>> 8 & 255] ^ T5[c >>> 16 & 255] ^ T4[c >>> 24] ^ T3[b[i + 4]] ^ T2[b[i + 5]] ^ T1[b[i + 6]] ^ T0[b[i + 7]];
    }
    for (; i < b.length; i++) c = T0[(c ^ b[i]) & 255] ^ c >>> 8;
    return ~c >>> 0;
  };
  const view = async (file, from, to) => new DataView(await file.slice(from, to).arrayBuffer());
  /* Names are UTF-8 in most zips, whether they say so or not. The rest are from older Windows programs, in the alphabet of DOS. */
  const DOS = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
  const text = b => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return Array.from(b, c => c < 128 ? String.fromCharCode(c) : DOS[c - 128]).join(''); } };
  const big = (v, p) => Number(v.getBigUint64(p, true));

  /* Every file in the zip, unread: { zip, path, at, packed, size, method, crc, locked, time }. */
  async function list(zip) {
    const from = Math.max(0, zip.size - 65557), v = await view(zip, from, zip.size);
    let p = v.byteLength - 22;
    while (p >= 0 && v.getUint32(p, true) !== 0x06054b50) p--;
    if (p < 0) throw new Error('not a zip, or incomplete');
    let count = v.getUint16(p + 10, true), size = v.getUint32(p + 12, true), start = v.getUint32(p + 16, true);
    if (p >= 20 && v.getUint32(p - 20, true) === 0x07064b50) {                  // over 4 GB, or very many files
      const at = big(v, p - 12), w = await view(zip, at, at + 56);
      count = big(w, 32); size = big(w, 40); start = big(w, 48);
    }
    const d = await view(zip, start, start + size), out = [];
    for (let q = 0; count-- > 0; ) {
      if (d.getUint32(q, true) !== 0x02014b50) throw new Error('the zip is damaged');
      const n = d.getUint16(q + 28, true), x = d.getUint16(q + 30, true), name = new Uint8Array(d.buffer, q + 46, n);
      const day = d.getUint16(q + 14, true), t = d.getUint16(q + 12, true);
      const e = {
        zip, method: d.getUint16(q + 10, true), crc: d.getUint32(q + 16, true), locked: !!(d.getUint16(q + 8, true) & 1),
        packed: d.getUint32(q + 20, true), size: d.getUint32(q + 24, true), at: d.getUint32(q + 42, true),
        path: text(name).split(/[\\/]/).filter(s => s && s !== '.' && s !== '..').join('/'),
        time: +new Date(1980 + (day >> 9), (day >> 5 & 15) - 1, day & 31, t >> 11, t >> 5 & 63, (t & 31) * 2),
      };
      for (let f = q + 46 + n, end = f + x; f + 4 <= end; f += 4 + d.getUint16(f + 2, true)) {
        const id = d.getUint16(f, true);
        if (id === 0x5455 && d.getUint16(f + 2, true) > 4 && d.getUint8(f + 4) & 1) e.time = d.getInt32(f + 5, true) * 1000;   // to the second, in any time zone
        if (id !== 1) continue;                                                 // the 64-bit sizes, only those that need it
        let g = f + 4;
        for (const k of ['size', 'packed', 'at']) if (e[k] === 0xFFFFFFFF) { e[k] = big(d, g); g += 8; }
      }
      if (name[n - 1] !== 47 && name[n - 1] !== 92 && !/(^|\/)(__MACOSX\/|\.[^/]*$)/.test(e.path)) out.push(e);
      q += 46 + n + x + d.getUint16(q + 32, true);
    }
    return out;
  }

  /* One file's contents, exactly as they were before zipping. */
  async function open(e) {
    if (e.locked) throw new Error('the zip has a password');
    if (e.method && e.method !== 8) throw new Error('compressed in a way this page cannot read');
    const h = await view(e.zip, e.at, e.at + 30), from = e.at + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    const raw = e.zip.slice(from, from + e.packed);
    let b;
    try { b = new Uint8Array(await (e.method ? new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))) : raw).arrayBuffer()); }
    catch (x) { if (x instanceof RangeError) throw x; }
    if (!b || b.length !== e.size || crc(b) !== e.crc) throw new Error('damaged inside the zip');
    return b;
  }

  /* Pack [{ path, time, read: async () => Blob }]. */
  async function pack(files) {
    const parts = [], dir = []; let off = 0;
    for (const { path, time, read } of files) {
      const blob = await read(), b = new Uint8Array(await blob.arrayBuffer()), name = new TextEncoder().encode(path), d = new Date(time);
      /* The zip's own time is local and to 2 seconds; this one is exact. */
      const secs = Math.floor(time / 1000), exact = new DataView(new ArrayBuffer(secs === (secs | 0) ? 9 : 0));
      if (exact.byteLength) { exact.setUint16(0, 0x5455, true); exact.setUint16(2, 5, true); exact.setUint8(4, 1); exact.setInt32(5, secs, true); }
      const h = new DataView(new ArrayBuffer(26));
      h.setUint16(0, 20, true); h.setUint16(2, 0x800, true);
      h.setUint16(6, d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, true);
      h.setUint16(8, Math.max(0, d.getFullYear() - 1980) << 9 | d.getMonth() + 1 << 5 | d.getDate(), true);
      h.setUint32(10, crc(b), true); h.setUint32(14, b.length, true); h.setUint32(18, b.length, true); h.setUint16(22, name.length, true); h.setUint16(24, exact.byteLength, true);
      parts.push('PK\x03\x04', h.buffer, name, exact.buffer, blob);
      const t = new DataView(new ArrayBuffer(14)); t.setUint32(10, off, true);
      dir.push('PK\x01\x02', new Uint8Array([20, 0]), h.buffer, t.buffer, name, exact.buffer);
      off += 30 + name.length + exact.byteLength + b.length;
    }
    const central = new Blob(dir), e = new DataView(new ArrayBuffer(18));
    e.setUint16(4, files.length, true); e.setUint16(6, files.length, true); e.setUint32(8, central.size, true); e.setUint32(12, off, true);
    return new Blob([...parts, central, 'PK\x05\x06', e.buffer], { type: 'application/zip' });
  }
  return { list, open, pack };
})();
if (typeof module !== 'undefined') module.exports = Zip;
