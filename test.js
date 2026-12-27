/* node test.js   (uses generated pictures only) */
'use strict';
const assert = require('assert'), J = require('./jpeg.js'), Dust = require('./dust.js');
const W = 1620, H = 1080;
let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** Build a 4:2:0 JPEG from luma(x,y); `extra` = more header segments, `tail` = bytes after the image. */
function make(luma, extra = [], tail = []) {
  const q = new Uint16Array(64).fill(2), planes = [new J.Plane(1, 2, 2, 0), new J.Plane(2, 1, 1, 0), new J.Plane(3, 1, 1, 0)];
  const img = { bytes: Uint8Array.from(tail), tail: 0, width: W, height: H, hmax: 2, vmax: 2, mcux: Math.ceil(W / 16), mcuy: Math.ceil(H / 16), planes };
  img.segments = [...extra, Uint8Array.from([0xFF, 0xDB, 0, 67, 0, ...q]), null];
  for (const p of planes) { p.alloc(img); p.q = q; }
  const d = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d[y * W + x] = Math.max(0, Math.min(255, luma(x, y))) - 128;
  planes[0].applyDelta(0, 0, W, H, d);
  return J.encode(img);
}
/** Light let through at (x,y) at f/N: each speck's shadow is 83/N px wide and spreads the same loss thinner. */
const dust = (N, stretch = 1) => {
  const R = 83 / N, map = Float32Array.from({ length: W * H }, () => 1);
  for (const [mx, my, area] of Dust.DUST) {
    const cx = Math.round(W / 2 + (mx - W / 2) * stretch), cy = Math.round(H / 2 + (my - H / 2) * stretch);
    const r = Math.max(R, Math.sqrt(area / Math.PI)), loss = 0.9 * area / Math.PI / (r * r);
    for (let y = Math.max(0, cy - 40); y < Math.min(H, cy + 40); y++) for (let x = Math.max(0, cx - 40); x < Math.min(W, cx + 40); x++)
      map[y * W + x] *= (1 - loss / (1 + Math.exp((Math.hypot(x - cx, y - cy) - r) * 2.5))) ** (1 / 2.2);
  }
  return (x, y) => map[y * W + x];
};
const sky = (x, y) => 120 + y / 12 + (rnd() - .5) * 3;
const lum = b => J.decode(b).planes[0].read(0, 0, W, H);
const test = (name, f) => { f(); console.log('ok  ' + name); };

test('re-encoding is lossless', () => {
  const a = make(sky), b = J.encode(J.decode(a));
  J.decode(a).planes.forEach((p, i) => assert.deepStrictEqual(p.coef, J.decode(b).planes[i].coef));
});
for (const [N, least] of [[32, 90], [22, 80], [16, 50], [11, 20], [8, 6]]) test('removes dust from sky at f/' + N, () => {
  const shade = dust(N), src = make((x, y) => sky(x, y) * shade(x, y)), res = Dust.clean(src), a = lum(src), b = lum(res.bytes);
  assert(res.spots.length >= least, `only ${res.spots.length} fixed`);
  for (const [x, y] of Dust.DUST.slice(0, 5)) {
    let m = 0; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) m += b[(y + j) * W + x + i] / 9;
    assert(Math.abs(m - 120 - y / 12) < 1.6, `residue ${m - 120 - y / 12} at ${x},${y}`);
  }
  // nothing beyond the 16 px blocks around each repair may move at all
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (a[y * W + x] !== b[y * W + x])
    assert(res.spots.some(s => Math.hypot(s.x - x, s.y - y) < 1.4 * s.r + 28), `stray change at ${x},${y}`);
});
test('a lens that spreads the dust pattern outward is allowed for', () => {
  const shade = dust(16, 1.01), res = Dust.clean(make((x, y) => sky(x, y) * shade(x, y)));
  assert(res.spots.length >= 50, `only ${res.spots.length} fixed`); assert(Math.abs(res.shadow.stretch - 1.01) < 0.004);
});
test('the recorded f-number is read, and a wrong one does no harm', () => {
  const exif = (n, d) => { const b = Buffer.alloc(66); b.writeUInt16BE(0xFFE1, 0); b.writeUInt16BE(64, 2); b.write('Exif', 4); const t = b.subarray(10);
    t.write('II'); t.writeUInt16LE(42, 2); t.writeUInt32LE(8, 4); t.writeUInt16LE(1, 8); t.writeUInt16LE(0x8769, 10); t.writeUInt16LE(4, 12); t.writeUInt32LE(1, 14); t.writeUInt32LE(26, 18);
    t.writeUInt16LE(1, 26); t.writeUInt16LE(0x829D, 28); t.writeUInt16LE(5, 30); t.writeUInt32LE(1, 32); t.writeUInt32LE(44, 36); t.writeUInt32LE(n, 44); t.writeUInt32LE(d, 48); return Uint8Array.from(b); };
  const shade = dust(16);
  for (const [n, d, f] of [[160, 10, 16], [28, 10, 2.8], [0, 0, null]]) {
    const r = Dust.clean(make((x, y) => sky(x, y) * shade(x, y), [exif(n, d)]));
    assert.strictEqual(r.fnum, f); assert(r.spots.length >= 50, `only ${r.spots.length} fixed`);
  }
});
test('clean sky is returned untouched', () => { const s = make(sky); assert.strictEqual(Dust.clean(s).bytes, s); });
test('dust too faint to see at f/3.5 is left alone', () => { const shade = dust(3.5), s = make((x, y) => sky(x, y) * shade(x, y)); assert.strictEqual(Dust.clean(s).bytes, s); });
test('dust lost in texture is left alone', () => {
  const grid = Float32Array.from({ length: 700 * 700 }, () => 90 + (rnd() - .5) * 120);
  const shade = dust(22), s = make((x, y) => grid[(y / 3 | 0) * 700 + (x / 3 | 0)] * shade(x, y));
  assert.strictEqual(Dust.clean(s).bytes, s);
});
test('previews embedded after the image stay reachable', () => {
  const mpf = [0xFF, 0xE2, 0, 0, 77, 80, 70, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 0xB0, 2, 0, 7, 0, 0, 0, 32, 0, 0, 0, 26, 0, 0, 0, 0,
    0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0];
  mpf[3] = mpf.length - 2;
  const preview = [0xFF, 0xD8, 0xFF, 0xD9];
  const shade = dust(22), s = Buffer.from(make((x, y) => sky(x, y) * shade(x, y), [Uint8Array.from(mpf)], preview));
  const base = 2 + 8, at = base + 26, main = s.length - 4;  // TIFF header follows SOI + marker + length + "MPF\0"
  s.writeUInt32BE(main, at + 4); s.writeUInt32BE(main - base, at + 16 + 8);
  const out = Buffer.from(Dust.clean(s).bytes);
  assert.notStrictEqual(out.length, s.length);
  assert.strictEqual(out.readUInt32BE(at + 4), out.length - 4);
  assert.deepStrictEqual([...out.subarray(base + out.readUInt32BE(at + 24))], preview);
});
test('damaged files are refused, not half-saved', () => { const s = make(sky); assert.throws(() => Dust.clean(s.slice(0, s.length >> 1))); assert.throws(() => Dust.clean(Uint8Array.from([1, 2, 3]))); });
