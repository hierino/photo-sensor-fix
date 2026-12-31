/*
 * Minimal lossless-edit JPEG codec.
 *
 * decode() stops at the quantised DCT coefficients; encode() writes them back.
 * Nothing in between touches a block unless Plane.applyDelta() is called on it, so
 * every untouched 8x8 block survives bit-for-bit: no generation loss, and EXIF, ICC
 * profile, thumbnails etc. are copied verbatim.
 *
 * Reads baseline / extended / progressive Huffman JPEGs, 8-bit, grey or 3-component.
 */
(function (root) {
'use strict';

const ZZ = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]);

// Orthonormal DCT basis: DCT[u*8+x]
const DCT = new Float64Array(64);
for (let u = 0; u < 8; u++) for (let x = 0; x < 8; x++)
  DCT[u * 8 + x] = (u ? 0.5 : Math.SQRT1_2 / 2) * Math.cos((2 * x + 1) * u * Math.PI / 16);

/** For each zigzag place, the most that u + v can be up to there: the diagonal it is on. */
const DIAGONAL = Uint8Array.from({ length: 64 }, (_, i) => { let d = 0; for (let k = 0; k <= i; k++) d = Math.max(d, (ZZ[k] >> 3) + (ZZ[k] & 7)); return d; });

/** Block at coef[o...], dequantised by q, to pixels. Most coefficients are zero, so only the others are added up; none is set beyond zigzag place `last`. */
function idct(coef, o, q, out, last) {
  if (!last) { out.fill(coef[o] * q[0] * DCT[0] * DCT[0]); return; }   // one flat tone
  out.fill(0);
  for (let far = DIAGONAL[last], v = 0; v < 8 && v <= far; v++) {
    const row = v * 8, most = Math.min(7, far - v);
    let any = false, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0;                    // the row's own transform, x = 0 to 7
    for (let u = 0; u <= most; u++) {
      const n = coef[o + row + u];
      if (!n) continue;
      const k = n * q[row + u], t = u * 8;
      any = true;
      a += k * DCT[t]; b += k * DCT[t + 1]; c += k * DCT[t + 2]; d += k * DCT[t + 3]; e += k * DCT[t + 4]; f += k * DCT[t + 5]; g += k * DCT[t + 6]; h += k * DCT[t + 7];
    }
    if (any) for (let y = 0, i = 0; y < 8; y++, i += 8) {
      const k = DCT[row + y];
      out[i] += a * k; out[i + 1] += b * k; out[i + 2] += c * k; out[i + 3] += d * k; out[i + 4] += e * k; out[i + 5] += f * k; out[i + 6] += g * k; out[i + 7] += h * k;
    }
  }
}
const tmp = new Float64Array(64);
function fdct(src, out) {
  for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) {
    let s = 0;
    for (let x = 0; x < 8; x++) s += src[y * 8 + x] * DCT[u * 8 + x];
    tmp[y * 8 + u] = s;
  }
  for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) {
    let s = 0;
    for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * DCT[v * 8 + y];
    out[v * 8 + u] = s;
  }
}

/** One colour component: quantised coefficients plus on-demand pixel access. */
class Plane {
  constructor(id, h, v, tq) { this.id = id; this.h = h; this.v = v; this.tq = tq; }
  alloc(img) {
    this.w = Math.ceil(img.width * this.h / img.hmax);    // real samples
    this.ht = Math.ceil(img.height * this.v / img.vmax);
    this.bw = Math.ceil(this.w / 8);                      // blocks in a non-interleaved scan
    this.bh = Math.ceil(this.ht / 8);
    this.stride = img.mcux * this.h;                      // blocks stored, incl. MCU padding
    this.rows = img.mcuy * this.v;
    this.coef = new Int16Array(this.stride * this.rows * 64);
    this.last = new Uint8Array(this.stride * this.rows);  // per block: no coefficient beyond this one (in zigzag order) is set
    this.sx = img.hmax / this.h;                          // luma pixels per sample
    this.sy = img.vmax / this.v;
    this.edits = [];                                      // areas changed by applyDelta: [x0, y0, x1, y1], whole blocks
  }
  /** Decode samples [x0,x0+w) x [y0,y0+h), unclipped floats 0..255. Must lie inside the plane. */
  read(x0, y0, w, h) {
    const out = new Float32Array(w * h), p = new Float64Array(64);
    for (let by = y0 >> 3; by <= (y0 + h - 1) >> 3; by++) for (let bx = x0 >> 3; bx <= (x0 + w - 1) >> 3; bx++) {
      const b = by * this.stride + bx;
      idct(this.coef, b * 64, this.q, p, this.last[b]);
      const left = Math.max(0, x0 - bx * 8), right = Math.min(8, x0 + w - bx * 8), end = Math.min(8, y0 + h - by * 8);
      for (let y = Math.max(0, y0 - by * 8); y < end; y++)
        for (let x = left, o = (by * 8 + y - y0) * w + bx * 8 - x0; x < right; x++) out[o + x] = p[y * 8 + x] + 128;
    }
    return out;
  }
  /**
   * Add `delta` (w*h floats at x0,y0) to the picture. Only blocks with a non-zero delta are
   * touched, and in those only the coefficients that the delta actually moves.
   */
  applyDelta(x0, y0, w, h, delta) {
    const d = new Float64Array(64), f = new Float64Array(64), q = this.q;
    let changed = 0;
    for (let by = y0 >> 3; by <= (y0 + h - 1) >> 3; by++) for (let bx = x0 >> 3; bx <= (x0 + w - 1) >> 3; bx++) {
      let any = false;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        // replicate into the padding past the picture edge, so the edge itself gets no ringing
        const px = Math.min(bx * 8 + x, this.w - 1) - x0, py = Math.min(by * 8 + y, this.ht - 1) - y0;
        const val = px >= 0 && py >= 0 && px < w && py < h ? delta[py * w + px] : 0;
        d[y * 8 + x] = val;
        if (val) any = true;
      }
      if (!any) continue;
      fdct(d, f);
      const o = (by * this.stride + bx) * 64;
      let hit = false;
      for (let i = 0; i < 64; i++) {
        const c = Math.round(f[i] / q[i]);
        if (!c) continue;
        const lim = i ? 1023 : 1024;                      // baseline coefficient range
        this.coef[o + i] = Math.max(-lim, Math.min(lim - (i ? 0 : 1), this.coef[o + i] + c));
        hit = true;
      }
      if (hit) { this.last[o >> 6] = 63; changed++; }
    }
    if (changed) this.edits.push([x0 & ~7, y0 & ~7, (x0 + w + 7) & ~7, (y0 + h + 7) & ~7]);
    return changed;
  }
}

function huffTable(counts, symbols) {
  // 16-bit lookup, two levels: 9-bit fast path then canonical search
  const fast = new Int16Array(512).fill(-1), maxcode = new Int32Array(18), valoff = new Int32Array(17);
  let code = 0, k = 0;
  for (let len = 1; len <= 16; len++) {
    valoff[len] = k - code;
    for (let i = 0; i < counts[len - 1]; i++, code++, k++)
      if (len <= 9) for (let j = 0; j < 1 << (9 - len); j++) fast[(code << (9 - len)) + j] = (len << 8) | symbols[k];
    maxcode[len] = counts[len - 1] ? code : -1;
    code <<= 1;
  }
  return { fast, maxcode, valoff, symbols };
}

function fail(msg) { throw new Error(msg); }

function decode(bytes) {
  if (bytes[0] !== 0xFF || bytes[1] !== 0xD8) fail('not a JPEG');
  const img = { bytes, segments: [], planes: [] };
  const qt = [], dc = [], ac = [];
  let p = 2, restart = 0, sof = 0, scans = 0;
  const u16 = i => (bytes[i] << 8) | bytes[i + 1];

  for (;;) {
    while (p < bytes.length && bytes[p] !== 0xFF) p++;
    while (bytes[p] === 0xFF) p++;
    if (p >= bytes.length) { if (scans) { img.tail = bytes.length; break; } fail('truncated file'); }
    const m = bytes[p++];
    if (m === 0xD9) { img.tail = p; break; }
    if (m === 0x01 || (m >= 0xD0 && m <= 0xD7)) continue;
    const len = u16(p), s = p + 2, e = p + len;
    if (len < 2 || e > bytes.length) fail('truncated file');
    if (m === 0xC4) {
      for (let i = s; i < e;) {
        const tc = bytes[i++], counts = bytes.subarray(i, i + 16);
        let n = 0; for (const c of counts) n += c;
        (tc >> 4 ? ac : dc)[tc & 15] = huffTable(counts, bytes.subarray(i + 16, i + 16 + n));
        i += 16 + n;
      }
    } else if (m === 0xDB) {
      if (scans) fail('unusual JPEG (quantisation table redefined mid-file)');
      for (let i = s; i < e;) {
        const pq = bytes[i] >> 4, t = new Uint16Array(64);
        qt[bytes[i++] & 15] = t;
        for (let k = 0; k < 64; k++) { t[ZZ[k]] = pq ? u16(i) : bytes[i]; i += pq ? 2 : 1; }
        if (pq) img.wideQ = true;
      }
      img.segments.push(bytes.subarray(p - 2, e));
    } else if (m === 0xDD) restart = u16(s);
    else if (m === 0xC0 || m === 0xC1 || m === 0xC2) {
      if (sof) fail('unusual JPEG (multiple frames)');
      sof = m;
      if (bytes[s] !== 8) fail('only 8-bit JPEGs are supported');
      img.height = u16(s + 1); img.width = u16(s + 3);
      const n = bytes[s + 5];
      if (n !== 1 && n !== 3) fail('only greyscale and 3-channel JPEGs are supported');
      if (!img.height || !img.width) fail('unusual JPEG (no size in header)');
      for (let i = 0; i < n; i++) {
        const o = s + 6 + i * 3;
        img.planes.push(new Plane(bytes[o], bytes[o + 1] >> 4, bytes[o + 1] & 15, bytes[o + 2]));
      }
      if (n === 1) img.planes[0].h = img.planes[0].v = 1;
      img.hmax = Math.max(...img.planes.map(c => c.h)); img.vmax = Math.max(...img.planes.map(c => c.v));
      img.mcux = Math.ceil(img.width / 8 / img.hmax); img.mcuy = Math.ceil(img.height / 8 / img.vmax);
      for (const c of img.planes) c.alloc(img);
      img.segments.push(null);                             // SOF goes back in at this position
    } else if (m === 0xDA) {
      if (!sof) fail('unusual JPEG (scan before frame)');
      const n = bytes[s], comps = [];
      for (let i = 0; i < n; i++) {
        const c = img.planes.find(c => c.id === bytes[s + 1 + i * 2]) || fail('corrupt scan header');
        const t = bytes[s + 2 + i * 2];
        comps.push({ c, dc: dc[t >> 4], ac: ac[t & 15], pred: 0 });
      }
      const o = s + 1 + n * 2;
      p = decodeScan(img, bytes, e, comps, sof === 0xC2, restart, bytes[o], bytes[o + 1], bytes[o + 2] >> 4, bytes[o + 2] & 15);
      scans++;
      continue;
    } else if (m >= 0xC3 && m <= 0xCF && m !== 0xC8) fail('unsupported JPEG type (lossless or arithmetic)');
    else img.segments.push(bytes.subarray(p - 2, e));      // APPn, COM, ... verbatim
    p = e;
  }
  if (!scans) fail('no image data');
  for (const c of img.planes) c.q = qt[c.tq] || fail('missing quantisation table');
  return img;
}

function decodeScan(img, b, p, comps, progressive, restart, ss, se, ah, al) {
  let acc = 0, nbits = 0, eobrun = 0, hitMarker = false;
  function fill() {
    while (nbits <= 16) {
      let v = 0;
      if (!hitMarker) {
        v = b[p];
        if (v === undefined) { hitMarker = true; v = 0; }
        else if (v === 0xFF) {
          if (b[p + 1] === 0) p += 2; else { hitMarker = true; v = 0; }
        } else p++;
      }
      acc = ((acc << 8) | v) & 0x1FFFFFF; nbits += 8;
    }
  }
  function bits(n) {
    if (!n) return 0;
    if (nbits < n) fill();
    nbits -= n;
    return (acc >> nbits) & ((1 << n) - 1);
  }
  function sym(t) {
    if (nbits < 16) fill();
    const look = (acc >> (nbits - 9)) & 511, f = t.fast[look];
    if (f >= 0) { nbits -= f >> 8; return f & 255; }
    for (let len = 10; len <= 16; len++) {
      const code = (acc >> (nbits - len)) & ((1 << len) - 1);
      if (code < t.maxcode[len]) { nbits -= len; return t.symbols[code + t.valoff[len]]; }
    }
    return fail('corrupt image data');
  }
  function ext(n) { const v = bits(n); return n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v; }

  function baseline(k, co, o) {
    k.pred += ext(sym(k.dc)); co[o] = k.pred;
    let i = 1, last = 0;
    while (i < 64) {
      const rs = sym(k.ac), r = rs >> 4, s = rs & 15;
      if (!s) { if (r < 15) break; i += 16; continue; }
      i += r;
      if (i > 63) fail('corrupt image data');
      co[o + ZZ[last = i++]] = ext(s);
    }
    if (last > k.c.last[o >> 6]) k.c.last[o >> 6] = last;
  }
  function dcFirst(k, co, o) { k.pred += ext(sym(k.dc)); co[o] = k.pred * (1 << al); }
  function dcRefine(k, co, o) { if (bits(1)) co[o] |= 1 << al; }
  function acFirst(k, co, o) {
    if (eobrun) { eobrun--; return; }
    const at = o >> 6;
    for (let i = ss; i <= se;) {
      const rs = sym(k.ac), r = rs >> 4, s = rs & 15;
      if (!s) { if (r < 15) { eobrun = (1 << r) - 1 + bits(r); break; } i += 16; continue; }
      i += r;
      if (i > 63) fail('corrupt image data');
      if (i > k.c.last[at]) k.c.last[at] = i;
      co[o + ZZ[i++]] = ext(s) * (1 << al);
    }
  }
  function acRefine(k, co, o) {
    const p1 = 1 << al, m1 = -p1;
    let i = ss;
    const nudge = z => { if (bits(1) && !(co[z] & p1)) co[z] += co[z] >= 0 ? p1 : m1; };
    if (!eobrun) for (; i <= se; i++) {
      const rs = sym(k.ac);
      let r = rs >> 4, v = 0;
      if (rs & 15) v = bits(1) ? p1 : m1;
      else if (r < 15) { eobrun = (1 << r) + bits(r); break; }
      for (; i <= se; i++) {
        const z = o + ZZ[i];
        if (co[z]) nudge(z);
        else { if (!r) { if (v) { co[z] = v; if (i > k.c.last[o >> 6]) k.c.last[o >> 6] = i; } break; } r--; }
      }
    }
    if (eobrun) {
      for (; i <= se; i++) { const z = o + ZZ[i]; if (co[z]) nudge(z); }
      eobrun--;
    }
  }
  const fn = !progressive ? baseline : ss === 0 ? (ah ? dcRefine : dcFirst) : (ah ? acRefine : acFirst);
  for (const k of comps) {
    if ((!progressive || (ss === 0 && !ah)) && !k.dc) fail('missing Huffman table');
    if ((!progressive || ss > 0) && !k.ac) fail('missing Huffman table');
  }

  const single = comps.length === 1, c0 = comps[0].c;
  const nx = single ? c0.bw : img.mcux, total = nx * (single ? c0.bh : img.mcuy);
  for (let n = 0; n < total; n++) {
    if (restart && n && n % restart === 0) {
      acc = nbits = eobrun = 0; hitMarker = false;
      for (const k of comps) k.pred = 0;
      while (p < b.length && !(b[p] === 0xFF && b[p + 1] !== 0 && b[p + 1] !== 0xFF)) p++;
      if (b[p + 1] >= 0xD0 && b[p + 1] <= 0xD7) p += 2; else fail('corrupt image data');
    }
    const mx = n % nx, my = (n / nx) | 0;
    if (single) fn(comps[0], c0.coef, (my * c0.stride + mx) * 64);
    else for (const k of comps) for (let v = 0; v < k.c.v; v++) for (let h = 0; h < k.c.h; h++)
      fn(k, k.c.coef, ((my * k.c.v + v) * k.c.stride + mx * k.c.h + h) * 64);
  }
  // A scan cut short would otherwise decode as flat grey and look like a success.
  if (p >= b.length - 1 && hitMarker) fail('truncated file');
  while (p < b.length && !(b[p] === 0xFF && b[p + 1] !== 0 && b[p + 1] !== 0xFF)) p++;
  return p;
}

/** Optimal length-limited Huffman table (JPEG spec, Annex K.2). */
function buildHuff(freq) {
  const f = new Float64Array(257), size = new Uint8Array(257), next = new Int32Array(257).fill(-1);
  f.set(freq); f[256] = 1;                                 // reserves the all-ones code
  for (;;) {
    let a = -1, b = -1;
    for (let i = 0; i < 257; i++) if (f[i] && (a < 0 || f[i] <= f[a])) a = i;
    for (let i = 0; i < 257; i++) if (f[i] && i !== a && (b < 0 || f[i] <= f[b])) b = i;
    if (b < 0) break;
    f[a] += f[b]; f[b] = 0;
    for (size[a]++; next[a] >= 0; size[a]++) a = next[a];
    next[a] = b;
    for (size[b]++; next[b] >= 0; size[b]++) b = next[b];
  }
  const n = new Int32Array(258);
  for (let i = 0; i < 257; i++) if (size[i]) n[size[i]]++;
  for (let i = 257; i > 16; i--) while (n[i] > 0) {
    let j = i - 2; while (!n[j]) j--;
    n[i] -= 2; n[i - 1]++; n[j + 1] += 2; n[j]--;
  }
  let i = 16; while (!n[i]) i--; n[i]--;
  const symbols = [];
  for (let s = 1; s < 258; s++) for (let j = 0; j < 256; j++) if (size[j] === s) symbols.push(j);
  const code = new Int32Array(256), len = new Uint8Array(256);
  let c = 0, k = 0;
  for (let l = 1; l <= 16; l++, c <<= 1) for (let j = 0; j < n[l]; j++, c++, k++) { code[symbols[k]] = c; len[symbols[k]] = l; }
  return { counts: n.slice(1, 17), symbols, code, len };
}

const cat = v => 32 - Math.clz32(v < 0 ? -v : v);

function encode(img) {
  // Visit every block in interleaved order, a row of MCUs at a time, and list what to write as
  // value << 10 | table << 8 | symbol. Tables: luma DC, chroma DC, luma AC, chroma AC.
  const list = new Int32Array(64 * img.mcux * img.planes.reduce((a, c) => a + c.h * c.v, 0));
  function* rows() {
    const pred = img.planes.map(() => 0);
    for (let my = 0; my < img.mcuy; my++) yield row(my, pred);
  }
  function row(my, pred) {
    let n = 0;
    for (let mx = 0; mx < img.mcux; mx++) for (let ci = 0; ci < img.planes.length; ci++) {
      const c = img.planes[ci], co = c.coef, dc = ci ? 0x100 : 0, ac = dc | 0x200;
      for (let v = 0; v < c.v; v++) for (let h = 0; h < c.h; h++) {
        const o = ((my * c.v + v) * c.stride + mx * c.h + h) * 64, last = c.last[o >> 6];
        const diff = co[o] - pred[ci]; pred[ci] = co[o];
        list[n++] = diff << 10 | dc | cat(diff);
        let run = 0;
        for (let i = 1; i <= last; i++) {
          const val = co[o + ZZ[i]];
          if (!val) { run++; continue; }
          for (; run > 15; run -= 16) list[n++] = ac | 0xF0;
          list[n++] = val << 10 | ac | run << 4 | cat(val);
          run = 0;
        }
        if (run || last < 63) list[n++] = ac;
      }
    }
    return n;
  }
  // Tables are rebuilt because repaired blocks may need symbols the original tables lack; that
  // changes how bits are packed, not the picture.
  const freq = new Float64Array(1024);
  for (const n of rows()) for (let i = 0; i < n; i++) freq[list[i] & 1023]++;
  const tables = [0, 256, 512, 768].map(t => { const f = freq.subarray(t, t + 256); return f.some(x => x) ? buildHuff(f) : null; });   // greyscale has no chroma tables

  let out = new Uint8Array(img.bytes.length + 65536), n = 0;
  const room = k => { if (n + k > out.length) { const o = new Uint8Array((n + k) * 1.5 | 0); o.set(out.subarray(0, n)); out = o; } };
  const put = a => { room(a.length); out.set(a, n); n += a.length; };

  put([0xFF, 0xD8]);
  const grey = img.planes.length === 1;
  const sof = [0xFF, img.wideQ ? 0xC1 : 0xC0, 0, 8 + 3 * img.planes.length, 8, img.height >> 8, img.height & 255, img.width >> 8, img.width & 255, img.planes.length];
  for (const c of img.planes) sof.push(c.id, (c.h << 4) | c.v, c.tq);
  for (const s of img.segments) put(s || sof);
  for (const t of grey ? [0, 2] : [0, 2, 1, 3]) {
    const h = tables[t], len = 19 + h.symbols.length;
    put([0xFF, 0xC4, len >> 8, len & 255, (t >> 1 << 4) | (t & 1), ...h.counts, ...h.symbols]);
  }
  put([0xFF, 0xDA, 0, 6 + 2 * img.planes.length, img.planes.length, ...img.planes.flatMap((c, i) => [c.id, i ? 0x11 : 0]), 0, 63, 0]);

  // The code of every symbol, and its length, by the lowest 10 bits of a list entry.
  const code = new Int32Array(1024), size = new Uint8Array(1024);
  tables.forEach((t, i) => { if (t) { code.set(t.code, i * 256); size.set(t.len, i * 256); } });
  let acc = 0, nb = 0;
  const push = (v, k) => {
    acc = (acc << k) | v; nb += k;                         // k <= 24, nb < 8 beforehand
    while (nb >= 8) {
      const x = (acc >> (nb - 8)) & 255; nb -= 8;
      out[n++] = x; if (x === 255) out[n++] = 0;
    }
    acc &= (1 << nb) - 1;
  };
  for (const count of rows()) {
    room(count * 8);                                       // at most 4 bytes an entry, each perhaps followed by a zero
    for (let i = 0; i < count; i++) {
      const e = list[i], k = e & 15, c = code[e & 1023], l = size[e & 1023], v = (e >> 10) + (e < 0 ? (1 << k) - 1 : 0);   // v: the k bits after the code
      if (k + l <= 24) push(c << k | v, k + l); else { push(c, l); push(v, k); }
    }
  }
  if (nb) push((1 << (8 - nb)) - 1, 8 - nb);
  put([0xFF, 0xD9]);

  const end = n;
  if (img.tail < img.bytes.length) {                       // embedded previews and notes after the main image
    // They stay at the same place in the file, with zeros in the gap: maker notes point there in ways only the maker knows.
    if (n < img.tail) { room(img.tail - n); out.fill(0, n, img.tail); n = img.tail; }
    put(img.bytes.subarray(img.tail));
  }
  out = out.slice(0, n);
  if (end !== n) try { fixMpf(out, end, img.tail); } catch { /* a damaged index is kept as it was */ }
  return out;
}

/** Multi-Picture files index their trailing previews by offset; keep that index true. The main image ended at oldLen and now ends at `end`. */
function fixMpf(b, end, oldLen) {
  const shift = Math.max(0, end - oldLen);                 // how far the previews moved
  const dv = new DataView(b.buffer, b.byteOffset, b.length);
  for (let p = 2; b[p] === 0xFF && b[p + 1] !== 0xDA;) {
    const len = dv.getUint16(p + 2);
    if (b[p + 1] === 0xE2 && b[p + 4] === 0x4D && b[p + 5] === 0x50 && b[p + 6] === 0x46 && b[p + 7] === 0) {
      const t = p + 8, le = b[t] === 0x49, stop = p + 2 + len;
      const ifd = t + dv.getUint32(t + 4, le);
      for (let i = 0, k = dv.getUint16(ifd, le); i < k; i++) {
        const e = ifd + 2 + i * 12;
        if (dv.getUint16(e, le) !== 0xB002) continue;
        const cnt = dv.getUint32(e + 4, le), at = t + dv.getUint32(e + 8, le);
        for (let j = 0; j + 16 <= cnt && at + j + 16 <= stop; j += 16) {
          const size = dv.getUint32(at + j + 4, le), off = dv.getUint32(at + j + 8, le);
          if (off) dv.setUint32(at + j + 8, off + shift, le);
          else if (size) dv.setUint32(at + j + 4, size === oldLen ? end : size + shift, le);   // some count the gap before the first preview too
        }
      }
    }
    p += 2 + len;
  }
}

const api = { decode, encode, Plane };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DustJpeg = api;
})(typeof self !== 'undefined' ? self : this);
