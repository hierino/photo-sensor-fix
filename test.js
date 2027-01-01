/* node test.js   (uses generated pictures only; tests run side by side, one per processor core) */
'use strict';
const assert = require('assert'), os = require('os'), { Worker, isMainThread, parentPort } = require('worker_threads'), J = require('./jpeg.js'), Dust = require('./dust.js');
const DUST = require('./patterns.js')[0].dust, W = 1620, H = 1080;
let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** Build a JPEG, 4:2:0 unless `detail` says otherwise, from luma(x,y); `extra` = more header segments, `tail` = bytes after the image. */
function make(luma, extra = [], tail = [], detail = [2, 1, 1]) {
  const q = new Uint16Array(64).fill(2), planes = detail.map((n, i) => new J.Plane(i + 1, n, n, 0));
  const img = { bytes: Uint8Array.from(tail), tail: 0, width: W, height: H, hmax: 2, vmax: 2, mcux: Math.ceil(W / 16), mcuy: Math.ceil(H / 16), planes };
  img.segments = [...extra, Uint8Array.from([0xFF, 0xDB, 0, 67, 0, ...q]), null];
  for (const p of planes) { p.alloc(img); p.q = q; }
  const { w, ht, sx, sy } = planes[0], d = new Float32Array(w * ht);
  for (let y = 0; y < ht; y++) for (let x = 0; x < w; x++) d[y * w + x] = Math.max(0, Math.min(255, luma(x * sx, y * sy))) - 128;
  planes[0].applyDelta(0, 0, w, ht, d);
  return J.encode(img);
}
/** Light let through at (x,y) at f/N: a speck hides the part of the cone of light (radius 83/N px there) that it overlaps. */
const dust = (N, stretch = 1, specks = DUST) => {
  const R = 83 / N, map = Float32Array.from({ length: W * H }, () => 1);
  const overlap = (d, r) => d >= R + r ? 0 : d <= Math.abs(R - r) ? Math.PI * Math.min(R, r) ** 2 :
    r * r * Math.acos((d * d + r * r - R * R) / (2 * d * r)) + R * R * Math.acos((d * d + R * R - r * r) / (2 * d * R)) - Math.sqrt((-d + r + R) * (d + r - R) * (d - r + R) * (d + r + R)) / 2;
  for (const [mx, my, area] of specks) {
    const cx = (W - 1) / 2 + (mx - (W - 1) / 2) * stretch, cy = (H - 1) / 2 + (my - (H - 1) / 2) * stretch, r = Math.sqrt(area / Math.PI), q = R + r + 2;
    for (let y = Math.max(0, Math.floor(cy - q)); y < Math.min(H, cy + q); y++) for (let x = Math.max(0, Math.floor(cx - q)); x < Math.min(W, cx + q); x++) {
      let hid = 0; for (const a of [-0.6, 0, 0.6]) for (const b of [-0.6, 0, 0.6]) hid += overlap(Math.hypot(x + a - cx, y + b - cy), r) / 9;
      map[y * W + x] *= (1 - 0.9 * hid / (Math.PI * R * R)) ** (1 / 2.2);
    }
  }
  return (x, y) => map[y * W + x];
};
const sky = (x, y) => 120 + y / 12 + (rnd() - .5) * 3;
const lum = b => J.decode(b).planes[0].read(0, 0, W, H);
/** The header segment that says a photo was taken at f/(n/d). */
const exif = (n, d) => { const b = Buffer.alloc(66); b.writeUInt16BE(0xFFE1, 0); b.writeUInt16BE(64, 2); b.write('Exif', 4); const t = b.subarray(10);
  t.write('II'); t.writeUInt16LE(42, 2); t.writeUInt32LE(8, 4); t.writeUInt16LE(1, 8); t.writeUInt16LE(0x8769, 10); t.writeUInt16LE(4, 12); t.writeUInt32LE(1, 14); t.writeUInt32LE(26, 18);
  t.writeUInt16LE(1, 26); t.writeUInt16LE(0x829D, 28); t.writeUInt16LE(5, 30); t.writeUInt32LE(1, 32); t.writeUInt32LE(44, 36); t.writeUInt32LE(n, 44); t.writeUInt32LE(d, 48); return Uint8Array.from(b); };
const tests = [], test = (name, run) => tests.push({ name, run });

test('re-encoding is lossless', () => {
  const a = make(sky), b = J.encode(J.decode(a));
  J.decode(a).planes.forEach((p, i) => assert.deepStrictEqual(p.coef, J.decode(b).planes[i].coef));
});
test('the quick ways to a middle value and a length are exact', () => {
  const { middle, median, hypot } = Dust.parts;
  for (let n = 0; n < 200; n++) {
    const v = Float64Array.from({ length: n }, () => Math.round(rnd() * (n % 3 ? 1e6 : 5)) / 7), sorted = v.slice().sort(), k = rnd() * n | 0;   // every third with many alike
    assert.strictEqual(median(v), n ? sorted[n >> 1] : 0); assert.strictEqual(middle(v.slice(), n, k), n ? sorted[k] : 0);
    const a = (rnd() - .5) * 10 ** (n % 9), b = (rnd() - .5) * 100; assert(Math.abs(hypot(a, b) / Math.hypot(a, b) - 1) < 1e-15);
  }
});
const settled = (b, mx, my) => { const x = Math.round(mx), y = Math.round(my); let m = 0; for (let j = -2; j < 3; j++) for (let i = -2; i < 3; i++) m += b[(y + j) * W + x + i] / 25; return m - 120 - y / 12; };
for (const [N, least] of [[32, 300], [22, 180], [16, 100], [11, 50], [8, 20]]) test('removes dust from sky at f/' + N, () => {
  const shade = dust(N), src = make((x, y) => sky(x, y) * shade(x, y)), res = Dust.clean(src), a = lum(src), b = lum(res.bytes);
  assert(res.spots.length >= least, `only ${res.spots.length} fixed`);
  for (const [x, y] of DUST.slice(0, 8)) assert(Math.abs(settled(b, x, y)) < 1, `residue ${settled(b, x, y)} at ${x},${y}`);
  // nothing beyond the 16 px blocks around each repair may move at all
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (a[y * W + x] !== b[y * W + x])
    assert(res.spots.some(s => Math.hypot(s.x - x, s.y - y) < 1.45 * s.r + 24), `stray change at ${x},${y}`);
});
test('a lens that spreads the dust pattern outward is allowed for', () => {
  const shade = dust(16, 1.01), res = Dust.clean(make((x, y) => sky(x, y) * shade(x, y)));
  assert(res.spots.length >= 50, `only ${res.spots.length} fixed`); assert(Math.abs(res.shadow.stretch - 1.01) < 0.004);
});
test('the recorded f-number is read, and a wrong one does no harm', () => {
  const shade = dust(16);
  for (const [n, d, f] of [[160, 10, 16], [28, 10, 2.8], [0, 0, null]]) {
    const r = Dust.clean(make((x, y) => sky(x, y) * shade(x, y), [exif(n, d)]));
    assert.strictEqual(r.fnum, f); assert(r.spots.length >= 50, `only ${r.spots.length} fixed`);
  }
  const none = exif(16, 1); none[38] = 0x9A;                 // notes without an f-number, as from an old lens
  assert.strictEqual(Dust.clean(make((x, y) => sky(x, y) * shade(x, y), [none])).fnum, null);
});
test('a speck beside a dark tree or just above the horizon goes, and the edge stays', () => {
  const [[ax, ay], , , [bx, by]] = DUST, shade = dust(11);
  const scene = (x, y) => (Math.abs(x - ax) < 60 && Math.abs(y - ay) < 60 && x > ax + 15) || (Math.abs(x - bx) < 60 && Math.abs(y - by) < 40 && y > by + 14) ? 30 : sky(x, y);
  const src = make((x, y) => scene(x, y) * shade(x, y)), a = lum(src), b = lum(Dust.clean(src).bytes);
  for (const [x, y] of [[ax, ay], [bx, by]]) { assert(settled(a, x, y) < -2); assert(Math.abs(settled(b, x, y)) < 1.2, `residue ${settled(b, x, y)} at ${x},${y}`); }
  for (const [x, y] of [[ax + 30, ay], [bx, by + 28]]) assert(Math.abs(settled(b, x, y) - settled(a, x, y)) < 1);
});
test('dark blotches that are not where the dust is are left alone', () => {
  const spots = Array.from({ length: 300 }, () => [rnd() * W, rnd() * H]).filter(([x, y]) => DUST.every(d => Math.hypot(d[0] - x, d[1] - y) > 14));
  const map = Float32Array.from({ length: W * H }, () => 1);
  for (const [cx, cy] of spots) for (let y = Math.max(0, cy - 9 | 0); y < Math.min(H, cy + 9); y++) for (let x = Math.max(0, cx - 9 | 0); x < Math.min(W, cx + 9); x++) if (Math.hypot(x - cx, y - cy) < 6) map[y * W + x] = 0.94;
  const s = make((x, y) => sky(x, y) * map[y * W + x]); assert.strictEqual(Dust.clean(s).bytes, s);
});
test('one big speck shows the dust by itself, though the rest of the pattern is gone, but other things there do not', () => {
  const big = [696.7, 365.3, 36.8], pattern = [big, ...DUST], clouds = (x, y) => sky(x, y) + 9 * Math.sin(x / 130 + y / 210) + 6 * Math.sin(y / 75 - x / 300);
  const shade = dust(6.6, 1, [big]), moved = dust(6.6, 1, [[big[0] + 40, big[1] + 30, big[2]]]);
  for (const notes of [[], [exif(66, 10)]]) {
    const r = Dust.clean(make((x, y) => clouds(x, y) * shade(x, y), notes), pattern), b = lum(r.bytes), none = lum(make(clouds, notes));
    assert(r.spots.some(s => Math.hypot(s.x - big[0], s.y - big[1]) < 4), 'missed'); assert(r.spots.length < 4, `${r.spots.length} repairs`);
    const mean = d => { let m = 0; for (let j = -4; j < 5; j++) for (let i = -4; i < 5; i++) m += d[(365 + j) * W + 697 + i] / 81; return m; }; assert(Math.abs(mean(b) - mean(none)) < 0.7, `residue ${mean(b) - mean(none)}`);
    const wing = (x, y) => Math.abs((x - 697) * .8 + (y - 365) * .6) < 9 ? .97 : 1, puff = (x, y) => 1 - .025 * Math.exp(-(((x - 697) / 40) ** 2 + ((y - 365) / 22) ** 2));   // a faint bar, a soft cloud
    for (const other of [moved, wing, puff]) { const s = make((x, y) => clouds(x, y) * other(x, y), notes); assert.strictEqual(Dust.clean(s, pattern).bytes, s, 'changed a photo without dust'); }
  }
});
test('clean sky is returned untouched', () => { const s = make(sky); assert.strictEqual(Dust.clean(s).bytes, s); });
test('dust too faint to see at f/3.5 is left alone', () => { const shade = dust(3.5), s = make((x, y) => sky(x, y) * shade(x, y)); assert.strictEqual(Dust.clean(s).bytes, s); });
test('dust lost in texture is left alone', () => {
  const grid = Float32Array.from({ length: 700 * 700 }, () => 90 + (rnd() - .5) * 120);
  const shade = dust(22), s = make((x, y) => grid[(y / 3 | 0) * 700 + (x / 3 | 0)] * shade(x, y));
  assert.strictEqual(Dust.clean(s).bytes, s);
});
test('what follows the image stays reachable, whether the image shrinks or grows', () => {
  const mpf = [0xFF, 0xE2, 0, 0, 77, 80, 70, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 0xB0, 2, 0, 7, 0, 0, 0, 32, 0, 0, 0, 26, 0, 0, 0, 0,
    0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0];
  mpf[3] = mpf.length - 2;
  const preview = [0xFF, 0xD8, 0xFF, 0xD9], base = 2 + 8, at = base + 26;   // TIFF header follows SOI + marker + length + "MPF\0"
  const shade = dust(22), tight = Buffer.from(make((x, y) => sky(x, y) * shade(x, y), [Uint8Array.from(mpf)], preview));
  const index = b => { b.writeUInt32BE(b.length - 4, at + 4); b.writeUInt32BE(b.length - 4 - base, at + 16 + 8); return b; };
  const check = (out, end) => {
    assert.strictEqual(out.readUInt32BE(at + 4), end); assert.strictEqual(out.readUInt16BE(end - 2), 0xFFD9);
    assert.deepStrictEqual([...out.subarray(base + out.readUInt32BE(at + 24))], preview);
  };
  // stored loosely, as cameras do: here with filler before the end marker
  const loose = index(Buffer.concat([tight.subarray(0, -6), Buffer.alloc(50000, 255), tight.subarray(-6)])), out = Buffer.from(Dust.clean(loose).bytes);
  assert(!out.equals(loose)); assert.strictEqual(out.length, loose.length);   // nothing has moved, so the maker's own pointers hold too
  assert(out.subarray(-5000, -4).every(b => !b)); check(out, J.decode(out).tail);
  const img = J.decode(index(tight)); img.planes[0].applyDelta(0, 0, 400, 400, Float32Array.from({ length: 160000 }, () => rnd() * 90));
  const big = Buffer.from(J.encode(img)); assert(big.length > tight.length); check(big, big.length - 4);
  // a damaged index does not cost the photo
  loose.writeUInt32BE(0xFFFFFFF0, base + 4); assert(Dust.clean(loose).spots.length);
});
test('every note in the header is kept, byte for byte and in order', () => {
  const seg = (m, name, n) => { const b = Buffer.alloc(n, 7); b[0] = 0xFF; b[1] = m; b.writeUInt16BE(n - 2, 2); b.write(name, 4, 'latin1'); return Uint8Array.from(b); };
  const notes = [seg(0xE0, 'JFIF\0', 18), seg(0xE1, 'Exif\0\0II*\0', 65537), seg(0xE1, 'http://ns.adobe.com/xap/1.0/\0', 900), seg(0xE1, 'http://ns.adobe.com/xmp/extension/\0', 65537),
    seg(0xE2, 'ICC_PROFILE\0', 3000), seg(0xED, 'Photoshop 3.0\0', 400), seg(0xEF, 'maker', 50), seg(0xFE, 'a comment', 40)];
  const shade = dust(16), src = make((x, y) => sky(x, y) * shade(x, y), notes), r = Dust.clean(src);
  assert(r.spots.length); const all = Buffer.concat(notes);
  assert(Buffer.from(r.bytes).subarray(2, 2 + all.length).equals(all));
});
test('a photo that stores brightness coarser than colour is left alone', () => {
  const s = make(sky, [], [], [1, 2, 2]); assert.strictEqual(Dust.clean(s).bytes, s);
});
test('damaged files are refused, not half-saved', () => { const s = make(sky); assert.throws(() => Dust.clean(s.slice(0, s.length >> 1))); assert.throws(() => Dust.clean(Uint8Array.from([1, 2, 3]))); });
test('zips are read and written faithfully', async () => {   // a zip as other programs write them: deflated, folders, clutter
  const Zip = require('./zip.js'), zlib = require('zlib');
  const photo = Buffer.from(make(sky)), read = async () => new Blob([photo]), when = +new Date(2024, 4, 6, 7, 8, 10);
  const plain = Buffer.from(await (await Zip.pack([{ path: 'a/é.jpg', time: when, read }, { path: '__MACOSX/a/._é.jpg', time: when, read }, { path: '../../b.jpg', time: when, read }])).arrayBuffer());
  const list = await Zip.list(new Blob([plain]));
  assert.deepStrictEqual(list.map(e => [e.path, e.time, e.size]), [['a/é.jpg', when, photo.length], ['b.jpg', when, photo.length]]);
  for (const e of list) assert.deepStrictEqual(Buffer.from(await Zip.open(e)), photo);
  const body = zlib.deflateRawSync(photo), e = { ...list[0], method: 8, packed: body.length, at: 0 };
  const deflated = b => ({ ...e, zip: new Blob([Buffer.alloc(30), b]) });
  assert.deepStrictEqual(Buffer.from(await Zip.open(deflated(body))), photo);
  body[body.length >> 1] ^= 255;
  await assert.rejects(Zip.open(deflated(body)), /damaged/);
  await assert.rejects(Zip.open({ ...e, locked: true }), /password/);
  await assert.rejects(Zip.list(new Blob([plain.subarray(0, plain.length >> 1)])), /not a zip/);
});
test('file times survive a zip to the second, and in any time zone', async () => {
  const Zip = require('./zip.js'), read = async () => new Blob(['x']);
  for (const time of [+new Date(2024, 4, 6, 7, 8, 11, 500), Date.UTC(1975, 0, 1)]) {
    const zip = await Zip.pack([{ path: 'a.jpg', time, read }, { path: 'b.jpg', time, read }]), [a, b] = await Zip.list(zip);
    assert.strictEqual(a.time, Math.floor(time / 1000) * 1000); assert.strictEqual(b.time, a.time); assert.strictEqual(Buffer.from(await Zip.open(b)).toString(), 'x');
  }
  const [far] = await Zip.list(await Zip.pack([{ path: 'a.jpg', time: +new Date(2050, 0, 1), read }])); assert.strictEqual(far.time, +new Date(2050, 0, 1));   // too late for the exact kind
});
test('file names survive a zip, also one from an old Windows program', async () => {
  const Zip = require('./zip.js'), read = async () => new Blob(['x']), names = ['DSC_0001.JPG', 'a.b (1) #50%.jpeg', 'sub dir/Été ñ 写真 📷.Jpg', 'e\u0301.jpg'];
  const zip = Buffer.from(await (await Zip.pack([...names, 'M_nchen.jpg'].map(path => ({ path, time: 0, read })))).arrayBuffer());
  assert.deepStrictEqual((await Zip.list(new Blob([zip]))).map(e => e.path), [...names, 'M_nchen.jpg']);
  for (let i = -1; (i = zip.indexOf('M_nchen', i + 1)) >= 0;) zip[i + 1] = 0x81;                // ü in DOS
  const old = (await Zip.list(new Blob([zip]))).at(-1); assert.strictEqual(old.path, 'München.jpg'); assert.strictEqual((await Zip.open(old)).length, 1);
});
test('zip checksums are right', async () => {                // at every length, since they are worked out 8 bytes at a time
  const Zip = require('./zip.js');
  for (const n of [0, 1, 7, 8, 9, 1000, 65537]) {
    const b = Buffer.from(Uint8Array.from({ length: n }, () => rnd() * 256)), [e] = await Zip.list(await Zip.pack([{ path: 'x.jpg', time: 0, read: async () => new Blob([b]) }]));
    let c = -1; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = c & 1 ? c >>> 1 ^ 0xEDB88320 : c >>> 1; }
    assert.strictEqual(e.crc, ~c >>> 0);
  }
});
test('a folder comes out the same one at a time or several at once, and nothing is overwritten', () => {
  const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dust-'));
  try {
    const shade = dust(16), dusty = make((x, y) => sky(x, y) * shade(x, y)), clean = make(sky), at = f => path.join(dir, f), run = (...a) => spawnSync(process.execPath, [path.join(__dirname, 'clean.js'), ...a], { encoding: 'utf8' });
    fs.mkdirSync(at('in/sub'), { recursive: true });
    for (const [f, b] of [['1.jpg', dusty], ['2.jpg', clean], ['3.jpg', dusty.slice(0, 5000)], ['sub/1.jpg', dusty]]) fs.writeFileSync(at('in/' + f), b);
    const one = run(at('in'), '-o', at('one'), '-j', '1'), many = run(at('in'), '-o', at('many'), '-j', '3');
    assert.strictEqual(many.stdout.replaceAll(at('many'), ''), one.stdout.replaceAll(at('one'), '')); assert.strictEqual(many.stderr, one.stderr);
    assert.match(many.stdout, /4 photos, 2 cleaned, 1 unchanged, 1 failed/); assert.strictEqual(many.status, 1);
    for (const f of ['1.jpg', '2.jpg', 'sub/1.jpg']) assert(fs.readFileSync(at('many/' + f)).equals(fs.readFileSync(at('one/' + f))));
    for (const f of ['1.jpg', '2.jpg']) assert.strictEqual(Math.round(fs.statSync(at('many/' + f)).mtimeMs), Math.round(fs.statSync(at('in/' + f)).mtimeMs));
    assert(fs.readFileSync(at('many/1.jpg')).equals(Buffer.from(Dust.clean(dusty).bytes))); assert(!fs.existsSync(at('many/3.jpg')));
    assert.match(run(at('in'), '-p', 'nowhere').stderr, /No such pattern. .*New Zealand/); assert.match(run(at('in/1.jpg'), '-o', at('p'), '-p', 'new zealand').stdout, /1 cleaned/);
    assert.match(run(at('in/1.jpg'), '-o', at('in')).stderr, /would overwrite/); assert(fs.readFileSync(at('in/1.jpg')).equals(Buffer.from(dusty)));
    // the folder one is in, with a link that leads nowhere and a hidden file
    fs.mkdirSync(at('here')); fs.writeFileSync(at('here/1.jpg'), clean); fs.writeFileSync(at('here/._1.jpg'), 'x'); fs.symlinkSync(at('gone.jpg'), at('here/2.jpg'), 'junction');   // (a kind Windows allows everyone)
    assert.match(spawnSync(process.execPath, [path.join(__dirname, 'clean.js'), '.'], { cwd: at('here'), encoding: 'utf8' }).stdout, /2 photos, 0 cleaned, 1 unchanged, 1 failed/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/* ---- working out a new pattern ---- */
/** Photos of a sky over hills, each with another horizon and lens, on a sensor with these specks. */
const outing = (specks, count) => Array.from({ length: count }, (_, i) => {
  const N = [11, 16, 22, 13][i % 4], shade = dust(N, 1 + (i % 3 - 1) * 0.003, specks), a = rnd() * 7, h = i % 2 ? 800 + rnd() * 250 : 1200, grid = Float32Array.from({ length: 700 * 700 }, () => 90 + (rnd() - .5) * 120);
  return { bytes: make((x, y) => (y > h + 40 * Math.sin(x / 150 + a) ? grid[(y / 3 | 0) * 700 + (x / 3 | 0)] : sky(x, y)) * shade(x, y), [exif(N, 1)]) };
});
const learn = (photos, tell) => { const Learn = require('./learn.js'); return Learn.learn(photos, async (step, args, it) => Learn[step](...it ? [it.bytes] : [], ...args), tell); };
/** Specks nowhere near those of New Zealand's pattern, nor each other. */
const others = n => { const l = []; while (l.length < n) { const p = [20 + rnd() * (W - 40), 20 + rnd() * (H - 40), 2 + rnd() * 6]; if ([...DUST, ...l].every(d => Math.hypot(d[0] - p[0], d[1] - p[1]) > 16)) l.push(p); } return l; };
test('a new pattern is worked out from photos, saved, and cleans the next photo', async () => {
  const { pattern, report, readReport } = require('./learn.js'), specks = others(30), stages = new Set(), r = await learn(outing(specks, 8), s => stages.add(s));
  assert(r.found); assert.deepStrictEqual([...stages], ['survey', 'combine', 'probe', 'solve']);
  const near = (l, p) => l.some(d => Math.hypot(d[0] - p[0], d[1] - p[1]) < 3);
  assert.deepStrictEqual(specks.filter(p => !near(r.dust, p)), [], 'missed'); assert(r.dust.filter(p => !near(specks, p)).length <= 3, 'invented');
  const p = pattern('Été "24"', r, 'today'), back = readReport(report(p)); assert.deepStrictEqual(back, { name: p.name, dust: r.dust, photos: 8 });
  const [{ bytes }] = outing(specks, 1); assert(Dust.clean(bytes, back.dust).spots.length >= 25); assert.strictEqual(Dust.clean(bytes).bytes, bytes);   // and only with the right pattern
});
test('no pattern is made up where there is no dust', async () => { const r = await learn(outing([], 8)); assert(!r.found, `${r.dust.length} specks`); });
test('a pattern file is checked, then added to the list or put in place of the old one', () => {
  const { insert } = require('./add-pattern.js'), { readReport } = require('./learn.js'), text = require('fs').readFileSync(require('path').join(__dirname, 'patterns.js'), 'utf8');
  const load = t => { const m = { exports: {} }; new Function('module', t)(m); return m.exports; }, p = { name: `L'été "$&"`, dust: [[5, 6, 1], [1.5, 2, 3], [7, 8, 2]] }, one = insert(text, p), all = load(one);
  assert.deepStrictEqual(all.slice(0, -1), require('./patterns.js')); assert.deepStrictEqual(all.at(-1), { name: p.name, dust: [[1.5, 2, 3], [7, 8, 2], [5, 6, 1]] });
  assert.throws(() => insert(one, p), /already/); assert.throws(() => insert(one, { ...p, name: 'new zealand' }), /already/);
  const two = load(insert(one, { name: p.name, dust: [[9, 9, 9]] }, true)); assert.strictEqual(two.length, all.length); assert.deepStrictEqual(two.at(-1).dust, [[9, 9, 9]]); assert.deepStrictEqual(two[0], all[0]);
  const file = o => JSON.stringify({ ...p, ...o }); assert.strictEqual(readReport(file()).name, p.name);
  for (const bad of ['', 'hello', file().slice(0, -9), file({ name: ' ' }), file({ dust: [] }), file({ frame: [1, 2] }), file({ dust: [...p.dust, [1, 2]] }), file({ dust: [...p.dust, [-50, 2, 1]] }), file({ dust: [...p.dust, [1, 2, '3']] })]) assert.throws(() => readReport(bad), bad);
});

/* ---- has the dust changed? ---- */
const Changes = require('./changes.js');
/** What each photo leaves behind after cleaning, compared with the pattern. */
const review = (photos, dust = DUST) => Changes.compare(dust, photos.map(({ bytes }) => { const w = Changes.watch(dust); Dust.clean(bytes, dust, w); return w.trace; }));
const within = (l, [x, y], px = 3) => l.find(s => Math.hypot(s.x - x, s.y - y) < px);
/** Clear specks of the pattern, well inside the frame. */
const plainOnes = DUST.map((d, i) => [d, i]).filter(([[x, y, a]]) => a > 2.4 && x > 60 && y > 60 && x < W - 60 && y < 600);
test('dust that came and dust that went are both noticed, and nothing else is', () => {
  const came = others(6).map(([x, y], i) => [x, 60 + y * .5, 3 + i]), went = plainOnes.filter((_, i) => i % 4 === 1), stays = DUST.filter(d => !went.some(w => w[0] === d));
  const fresh = came.filter((c, i) => [...DUST, ...came.slice(0, i)].every(d => Math.hypot(d[0] - c[0], d[1] - c[1]) > 16)), r = review(outing([...stays, ...fresh].sort((a, b) => b[2] - a[2]), 9));
  assert.strictEqual(r.shows, 9); assert(fresh.length >= 4);
  for (const c of fresh) { const s = within(r.fresh, c, 1.5); assert(s, `missed ${c}`); assert(Math.abs(Math.log(s.area / c[2])) < 0.35, `area ${s.area} for ${c[2]}`); assert(s.photos >= 3); }
  assert.strictEqual(r.fresh.length, fresh.length, 'invented');
  const ids = went.map(w => w[1]); assert(r.gone.every(g => ids.includes(g.i)), `wrongly gone: ${r.gone.filter(g => !ids.includes(g.i)).map(g => DUST[g.i])}`); assert(r.gone.length >= 3, `only ${r.gone.length} of ${ids.length} gone`);
});
test('dust that has not changed is not said to have, and looking changes no photo', () => {
  const photos = outing(DUST, 6), r = review(photos); assert.strictEqual(r.shows, 6); assert.deepStrictEqual([r.fresh, r.gone, r.misfits], [[], [], 0]);
  const [{ bytes }] = photos; assert(Buffer.from(Dust.clean(bytes, DUST, Changes.watch(DUST)).bytes).equals(Buffer.from(Dust.clean(bytes).bytes)));
});
test('a big speck in a plain sky does not hide itself, and a burst does not outvote it', () => {
  const big = [696, 365, 40], specks = [...DUST.filter((_, i) => i !== 0 && i !== 2), big], huge = [0, 2];   // as on a real sensor: one big speck came, two went
  const dustless = dust(8, 1, specks.slice(0, -1));
  const view = (N, i, shade = dust(N, 1, specks)) => { const a = rnd() * 7, far = 60 + i * 25; return { bytes: make((x, y) => (sky(x, y) + 40 / (1 + Math.exp((365 + far + 12 * Math.sin(x / 90 + a) - y) / 6))) * shade(x, y), [exif(N * 10, 10)]) }; };
  const traces = [7.1, 8, 9].map((N, i) => view(N, i)).map(({ bytes }) => { const w = Changes.watch(DUST); Dust.clean(bytes, DUST, w); return w.trace; }), copies = traces.slice(0, 1).concat(traces);
  for (const t of traces) assert(t.noise[36 * 162 + 69] > 0 && t.noise[36 * 162 + 69] < 60, `the sky counts as ${t.noise[36 * 162 + 69] / 200} % uneven`);
  const healed = (() => { const { bytes } = view(8, 3, dustless), w = Changes.watch(DUST); Dust.clean(bytes, DUST, w); return w.trace; })();   // one photo without it
  const one = Changes.compare(DUST, [...copies, healed]), many = Changes.compare(DUST, [...copies, ...Array(30).fill(healed)]);
  for (const r of [one, many]) { const s = within(r.fresh, big, 2); assert(s, `missed among ${r.looked}`); assert(Math.abs(Math.log(s.area / big[2])) < 0.4, `area ${s.area}`); assert.strictEqual(r.fresh.length, 1, 'invented'); assert.strictEqual(s.photos, 3); }
  assert(one.gone.every(g => huge.includes(g.i)));
  assert(Math.abs(one.fresh[0].sure - many.fresh[0].sure) < 1e-9, 'copies of a photo changed the outcome');
});
test('what stands still on a tripod is not dust, though clouds move', () => {
  const shade = dust(16), things = others(5).map(([x, y]) => [x, y * .55, 6]), still = dust(16, 1, things);
  const view = i => { const clouds = Array.from({ length: 9 }, () => [rnd() * W, rnd() * 700, 60 + rnd() * 90]); return { bytes: make((x, y) => {
    let v = sky(x, y); for (const [a, b, r] of clouds) v += 30 * Math.exp(-((x - a) ** 2 / 4 + (y - b) ** 2) / (r * r));
    return (y > 760 + 60 * Math.sin(x / 170) + 15 * Math.sin(x / 23) ? 60 + 20 * Math.sin(x / 19) * Math.cos(y / 15) + (rnd() - .5) * 30 : v * still(x, y)) * shade(x, y); }, [exif(16, 1)]) }; };
  const r = review(Array.from({ length: 5 }, (_, i) => view(i))); assert.strictEqual(r.shows, 5); assert.deepStrictEqual([r.fresh, r.gone], [[], []]);
});
test('a pattern that does not fit is told from dust that has changed', () => {
  const r = review(outing(DUST, 4), others(100).sort((a, b) => b[2] - a[2])); assert.deepStrictEqual([r.shows, r.misfits, r.fresh, r.gone], [0, 4, [], []]);
  const clean = review(outing(DUST, 4).map(() => ({ bytes: make(sky, [exif(4, 1)]) }))); assert.deepStrictEqual([clean.shows, clean.misfits], [0, 0]);   // at f/4 dust need not show
});
test('a few photos, or ones that say nothing, lead to no conclusion', () => {
  for (const photos of [[], outing(others(20), 2), [{ bytes: make(sky, [], [], [1, 2, 2]) }]]) { const r = review(photos); assert.deepStrictEqual([r.fresh, r.gone], [[], []]); }
  assert.deepStrictEqual(Changes.compare(DUST, [null, undefined, null]).fresh, []);
});
test('a pattern brought up to date keeps its history, and its file is read back', () => {
  const { revise, report, readReport, pattern } = require('./learn.js'), { insert } = require('./add-pattern.js'), found = { looked: 9, shows: 7, fresh: [{ x: 5.04, y: 1079.9, area: 30.126, sure: 20, photos: 5, against: 1 }], gone: [{ i: 1, sure: 12, photos: 4 }] };
  const p = { name: 'New Zealand', dust: DUST }, copy = JSON.stringify(p), one = revise(p, 'Otago "27"', found, '1 May 2027');
  assert.strictEqual(JSON.stringify(p), copy); assert.deepStrictEqual(one.dust[0], [5, 1079, 30.13]); assert.strictEqual(one.dust.length, DUST.length); assert(!one.dust.includes(DUST[1])); assert(one.dust.every((d, i) => !i || d[2] <= one.dust[i - 1][2]));
  const back = readReport(report(one)); assert.deepStrictEqual([back.name, back.dust], [one.name, one.dust]); assert.match(report(one), /starting from the pattern "New Zealand"/);
  const two = revise(one, one.name, { ...found, fresh: [] }, '2 May 2027'); assert.strictEqual(two.about.changes.length, 2); assert.strictEqual(one.about.changes.length, 1); assert.deepStrictEqual(readReport(report(two)).dust, two.dust);
  const learned = pattern('A', { dust: DUST, cover: .5, firm: 9, given: 50, same: 0, skipped: [['small', 2]], failed: 0, photos: [{ fnum: 11, shadow: 7, stretch: 1, tone: 1 }], specks: [], all: [] }, 'x'), later = report(revise(learned, 'A', found));
  assert.deepStrictEqual(readReport(later).photos, 1); assert.match(later, /2 small/); assert(!/brought up to date/.test(report(learned)));
  const text = require('fs').readFileSync(require('path').join(__dirname, 'patterns.js'), 'utf8'); assert(insert(text, { ...back, name: 'New Zealand' }, true).includes('[5, 1079, 30.13]'));
});
test('every pattern in the app is sound', () => {
  const list = require('./patterns.js'); assert.strictEqual(list[0].name, 'New Zealand'); assert.strictEqual(new Set(list.map(p => p.name.toLowerCase())).size, list.length);
  for (const p of list) { require('./learn.js').readReport(JSON.stringify(p)); assert(p.dust.every((d, i) => !i || d[2] <= p.dust[i - 1][2])); }
});
test('the page has every file it needs, online and offline', () => {
  const fs = require('fs'), path = require('path'), read = f => fs.readFileSync(path.join(__dirname, f), 'utf8'), saved = eval(read('sw.js').match(/FILES = (\[.*?\])/)[1]);
  const used = [...read('index.html').matchAll(/<script src="(.+?)"/g)].map(m => m[1]).concat(eval(`[${read('worker.js').match(/importScripts\((.*?)\)/)[1]}]`));
  for (const f of used) { assert(saved.includes(f), f); assert(fs.existsSync(path.join(__dirname, f)), f); }
});

/* Every test starts from the same seed, so which thread runs it makes no difference. */
if (!isMainThread) parentPort.on('message', async i => {
  let error = null;
  seed = 1;
  try { await tests[i].run(); } catch (e) { error = e.stack; }
  parentPort.postMessage({ i, error });
});
else {
  const results = []; let next = 0, shown = 0;
  for (let k = 0; k < Math.min(tests.length, os.availableParallelism?.() ?? os.cpus().length); k++) {
    const w = new Worker(__filename), give = () => next < tests.length ? w.postMessage(next++) : w.terminate();
    w.on('message', ({ i, error }) => {
      results[i] = { error };
      for (; results[shown]; shown++) {                    // in order
        if (results[shown].error) { process.exitCode = 1; console.error(`FAILED  ${tests[shown].name}\n${results[shown].error}`); }
        else console.log('ok  ' + tests[shown].name);
      }
      give();
    });
    give();
  }
  process.on('exit', () => { if (shown < tests.length) { process.exitCode = 1; console.error(`Only ${shown} of ${tests.length} tests finished`); } });
}
