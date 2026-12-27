/*
 * Sensor-dust detection and repair.
 *
 * For every known dust position: is there a dark, compact blob here that stands clear of its
 * surroundings, and is it as strong as the other spots in this photo say it should be?
 * Only then is it replaced, using a matching patch from right beside it.
 */
(function (root) {
'use strict';
const J = typeof module !== 'undefined' && module.exports ? require('./jpeg.js') : root.DustJpeg;

/*
 * The dust map: [x, y, area] on a 1620 x 1080 landscape frame, scaled to each photo. Area is how
 * much of the sensor the speck covers, in square px. Built from two sky photos and two f/22 shots
 * of a white wall, fitted together so that one set of areas explains all four.
 * Got new dust? Add a line (most specks are 1 to 5). Had the sensor cleaned? Delete the ones that went.
 */
const REF = 1620, ASPECT = 1.5;
const DUST = [
  [396, 306, 21], [199, 223, 21], [347, 179, 21], [576, 517, 14.8], [1498, 1048, 12.4], [383, 104, 8.3],
  [1117, 890, 8.3], [1612, 231, 7.4], [745, 105, 7.4], [485, 1031, 6.2], [69, 343, 6.2], [1021, 1041, 5.5],
  [1601, 698, 5.2], [1304, 920, 5.2], [1556, 1014, 4.9], [141, 732, 4.6], [73, 960, 4.6], [748, 312, 4.6],
  [231, 250, 4.6], [124, 922, 4.4], [136, 1056, 4.4], [1052, 271, 4.1], [116, 687, 4.1], [345, 898, 4.1],
  [1362, 594, 4.1], [387, 112, 4.1], [926, 24, 3.7], [642, 26, 3.7], [584, 42, 3.5], [780, 223, 3.5],
  [963, 564, 3.5], [1568, 248, 3.5], [80, 424, 3.5], [90, 1016, 3.5], [551, 92, 3.3], [656, 10, 3.3],
  [1507, 647, 3.3], [246, 604, 3.3], [997, 103, 3.3], [1497, 741, 3.3], [744, 948, 3.1], [445, 0, 3.1],
  [895, 188, 2.9], [1109, 51, 2.7], [787, 152, 2.7], [1295, 14, 2.7], [1106, 224, 2.7], [557, 0, 2.6],
  [138, 101, 2.6], [789, 50, 2.6], [645, 159, 2.6], [1280, 356, 2.6], [939, 80, 2.4], [775, 271, 2.4],
  [951, 140, 2.4], [1405, 152, 2.4], [1245, 52, 2.4], [1215, 387, 2.4], [1270, 41, 2.4], [1117, 187, 2.4],
  [1212, 282, 2.3], [1042, 137, 2.2], [1370, 33, 2.2], [605, 122, 2.2], [171, 197, 2.2], [791, 238, 2],
  [1147, 175, 2], [1177, 205, 2], [1083, 175, 2], [587, 613, 2], [1134, 119, 2], [634, 34, 1.9],
  [848, 55, 1.9], [568, 140, 1.8], [399, 292, 1.8], [424, 77, 1.8], [416, 88, 1.8], [1010, 399, 1.8],
  [933, 202, 1.8], [773, 30, 1.8], [1044, 44, 1.7], [1063, 36, 1.7], [1147, 42, 1.7], [1364, 20, 1.5],
  [720, 74, 1.4], [1042, 220, 1.4], [740, 21, 1.4], [582, 297, 1.4], [484, 27, 1.4], [638, 322, 1.4],
  [849, 339, 1.4], [360, 162, 1.3], [728, 160, 1.3], [765, 202, 1.3], [1458, 107, 1.3], [594, 133, 1.3],
  [715, 301, 1.2], [944, 394, 1.1], [718, 261, 1.1], [598, 291, 1],
];

const cfg = {
  drift: 4,            // px (at 1620 wide) to search around a mapped position at first
  drift2: 2.5,         // the same, once the pattern is lined up with the photo
  minContrast: 0.009,  // fainter than this is invisible, so left alone
  minLevels: 1.2,      // same, in 8-bit levels
  clear: 3.5,          // spot depth must exceed surrounding texture by this factor
  overNoise: 3,        // or, for a speck of just the expected darkness, stand out this much from equal-sized areas beside it
  maxMismatch: 5,      // if the best patch nearby still differs by this many levels, it's too busy to judge
  evidence: 6,         // how sure (log-likelihood) that dust shows in the photo at all
};

let scratch = new Float64Array(256);
/** The middle value (upper one of two), by quickselect on a reused buffer: this runs a great many times. */
function median(a) {
  const n = a.length, k = n >> 1;
  if (!n) return 0;
  if (scratch.length < n) scratch = new Float64Array(n * 2);
  const s = scratch;
  for (let i = 0; i < n; i++) s[i] = a[i];
  for (let lo = 0, hi = n - 1; lo < hi;) {
    const p = s[(lo + hi) >> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (s[i] < p) i++;
      while (s[j] > p) j--;
      if (i <= j) { const t = s[i]; s[i++] = s[j]; s[j--] = t; }
    }
    if (k <= j) hi = j; else if (k >= i) lo = i; else break;
  }
  return s[k];
}

/** A view of a plane at 1/k size (k = 1, 2, 4 or 8), decoded only where it is looked at, and only once. */
function reduced(plane, k) {
  const n = 8 / k, w = Math.floor(plane.w / k), ht = Math.floor(plane.ht / k), W = Math.ceil(w / n), rows = new Map();
  const block = (bx, by) => {
    const id = by * W + bx; let t = rows.get(id);
    if (!t) {
      const bw = Math.min(8, plane.w - bx * 8), bh = Math.min(8, plane.ht - by * 8), d = plane.read(bx * 8, by * 8, bw, bh);
      t = new Float32Array(n * n);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) t[Math.floor(y / k) * n + Math.floor(x / k)] += d[y * bw + x] / (k * k);
      rows.set(id, t);
    }
    return t;
  };
  return { w, ht, read(x0, y0, rw, rh) {
    const out = new Float32Array(rw * rh);
    for (let by = Math.floor(y0 / n); by * n < y0 + rh; by++) for (let bx = Math.floor(x0 / n); bx * n < x0 + rw; bx++) {
      const t = block(bx, by);
      for (let y = Math.max(0, y0 - by * n); y < Math.min(n, y0 + rh - by * n); y++) for (let x = Math.max(0, x0 - bx * n); x < Math.min(n, x0 + rw - bx * n); x++)
        out[(by * n + y - y0) * rw + bx * n + x - x0] = t[y * n + x];
    }
    return out;
  } };
}

/** A plane region, edge-clamped window with optional light blur. */
function region(plane, cx, cy, half) {
  const x0 = Math.max(0, Math.floor(cx - half)), y0 = Math.max(0, Math.floor(cy - half));
  const x1 = Math.min(plane.w, Math.ceil(cx + half) + 1), y1 = Math.min(plane.ht, Math.ceil(cy + half) + 1);
  const w = x1 - x0, h = y1 - y0;
  return { x0, y0, w, h, d: plane.read(x0, y0, w, h) };
}
function blur(r, sigma) {
  const n = Math.max(1, Math.ceil(sigma * 2.5)), k = [];
  let s = 0;
  for (let i = -n; i <= n; i++) { k.push(Math.exp(-i * i / (2 * sigma * sigma))); s += k[k.length - 1]; }
  const K = Float32Array.from(k, v => v / s), { w, h } = r, mid = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0, o = y * w; x < w; x++) {
    let a = 0;
    if (x >= n && x < w - n) for (let i = 0, j = o + x - n; i <= 2 * n; i++, j++) a += r.d[j] * K[i];
    else for (let i = -n; i <= n; i++) a += r.d[o + Math.min(w - 1, Math.max(0, x + i))] * K[i + n];
    mid[o + x] = a;
  }
  for (let y = 0; y < h; y++) for (let i = -n; i <= n; i++) {
    const src = Math.min(h - 1, Math.max(0, y + i)) * w, o = y * w, c = K[i + n];
    for (let x = 0; x < w; x++) out[o + x] += mid[src + x] * c;
  }
  return { ...r, d: out };
}

/** About `max` evenly spread integer offsets with lo <= radius <= hi. */
function offsets(lo, hi, max) {
  const step = Math.max(1, Math.floor(Math.sqrt(Math.PI * (hi * hi - lo * lo) / max)));
  const o = [], R = Math.ceil(hi / step) * step;
  for (let y = -R; y <= R; y += step) for (let x = -R; x <= R; x += step) {
    const r = Math.hypot(x, y);
    if (r >= lo && r <= hi) o.push([x, y]);
  }
  return o;
}

/** Least-squares a + b*x + c*y through pts [[x,y,value,weight=1]...]. */
function fitPlane(pts) {
  let n = 0, sx = 0, sy = 0, sv = 0;
  for (const [x, y, v, w = 1] of pts) { n += w; sx += w * x; sy += w * y; sv += w * v; }
  const mx = sx / n, my = sy / n, mv = sv / n;
  let xx = 1e-6, yy = 1e-6, xy = 0, xv = 0, yv = 0;
  for (const [x, y, v, w = 1] of pts) { const a = x - mx, b = y - my, c = v - mv; xx += w * a * a; yy += w * b * b; xy += w * a * b; xv += w * a * c; yv += w * b * c; }
  const det = xx * yy - xy * xy, b = (xv * yy - yv * xy) / det, c = (yv * xx - xv * xy) / det;
  const at = (x, y) => mv + b * (x - mx) + c * (y - my);
  let ss = 0;
  for (const [x, y, v, w = 1] of pts) ss += w * (v - at(x, y)) ** 2;
  return { at, rms: Math.sqrt(ss / n) };
}

/*
 * What a speck looks like depends on the aperture. It sits just in front of the sensor, so its
 * shadow is as wide as the cone of light is there: a radius of about 83/N px (at 1620 wide) for
 * f/N. The light it blocks stays the same, spread thinner as the shadow grows. One number per
 * photo, the shadow radius, therefore predicts how big AND how dark every speck is.
 */
const SHADOW = 83, RADII = [1.6, 2, 2.5, 3.1, 3.9, 4.9, 6.1, 7.6, 9.5, 12, 15, 19];
const PROBES = [1.8, 3, 5, 8, 12.5];                       // disc sizes every speck is measured with
const probeSize = R => Math.max(1.8, 0.75 * R);            // the disc that suits a shadow of radius R

/** Overlap of a speck of radius r with the light cone of radius R, as a share of the cone. */
function cover(d, R, r) {
  if (d >= R + r) return 0;
  if (d <= Math.abs(R - r)) return Math.min(1, (r / R) ** 2);
  const a = Math.acos((d * d + r * r - R * R) / (2 * d * r)), b = Math.acos((d * d + R * R - r * r) / (2 * d * R));
  return (r * r * (a - Math.sin(2 * a) / 2) + R * R * (b - Math.sin(2 * b) / 2)) / (Math.PI * R * R);
}
/** Contrast (0..1) that a disc of radius r0 reads for a speck of this area (px²) at shadow radius R. */
function predict(area, R, r0 = probeSize(R)) {
  const r = Math.sqrt(area / Math.PI);
  const level = d => {                                     // includes the softness of lens, JPEG and our own blur
    let t = 2 * cover(d, R, r);
    for (let a = 0; a < 6; a++) t += cover(Math.hypot(d + 1.3 * Math.cos(a * Math.PI / 3), 1.3 * Math.sin(a * Math.PI / 3)), R, r);
    return (1 - 0.9 * t / 8) ** (1 / 2.2);
  };
  let core = 0;
  for (let i = 0; i < 8; i++) core += level(r0 * Math.sqrt((i + 0.5) / 8)) / 8;
  return 1 - core / level(1.7 * r0 + 3.75);
}

const surroundings = (Y, spot, u, r0, reach) => blur(region(Y, spot.x, spot.y, (3.9 * r0 + 12 + reach) * u), 0.55 * u);

/** Look at one mapped position for a dark disc of each size in `sizes`; one result per size. */
function probe(Y, spot, u, sizes, drift = cfg.drift, R = surroundings(Y, spot, u, Math.max(...sizes), drift)) {
  const D = drift * u, step = Math.max(1, Math.round(u));
  const val = (x, y) => { x -= R.x0; y -= R.y0; return x >= 0 && y >= 0 && x < R.w && y < R.h ? R.d[y * R.w + x] : -1; };
  const X = Math.round(spot.x), Yc = Math.round(spot.y), n = Math.floor(D / step);
  return sizes.map(r0 => {
    const r = r0 * u, core = offsets(0, r, 60), ring = offsets(1.7 * r + 2 * u, 1.7 * r + 5.5 * u, 90);
    const look = (cx, cy) => {
      let s = 0, k = 0; const around = [];
      for (const [x, y] of core) { const v = val(cx + x, cy + y); if (v >= 0) { s += v; k++; } }
      for (const [x, y] of ring) { const v = val(cx + x, cy + y); if (v >= 0) around.push(v); }
      if (k < core.length * 0.4 || around.length < ring.length * 0.4) return null;
      const bg = median(around);
      return { bg, depth: bg - s / k };
    };
    let best = null;
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const cx = X + i * step, cy = Yc + j * step;
      if (cx < 0 || cy < 0 || cx >= Y.w || cy >= Y.ht) continue;
      const l = look(cx, cy);
      if (!l) continue;
      const score = l.depth * r0 ** 0.8 * (1 - 0.03 * Math.hypot(i, j) * step / u);
      if (!best || score > best.score) best = { ...l, score, x: cx, y: cy, r, contrast: l.depth / Math.max(16, l.bg) };
    }
    if (best) {
      // How dark do discs of this size look right next door, where there is no speck?
      const v = [], far = 2.1 * r + 5 * u;
      for (let a = 0; a < 16; a++) {
        const l = look(Math.round(best.x + far * Math.cos(a * Math.PI / 8)), Math.round(best.y + far * Math.sin(a * Math.PI / 8)));
        if (l) v.push(Math.abs(l.depth / Math.max(16, l.bg)));
      }
      v.sort((a, b) => a - b);
      best.noise = v.length < 8 ? 1 : Math.max(0.0012, 1.48 * v[v.length >> 1]);
      best.grain = v.length < 8 ? 1 : 3.14 * v[v.length >> 2];               // same, from the quieter neighbours only
    }
    return best;
  });
}

/** Describe the speck at a mapped position, given the photo's shadow size. */
function measure(Y, spot, u, size) {
  const best = probe(Y, spot, u, [0.8, 1, 1.25].map(k => k * probeSize(size)), cfg.drift2).reduce((a, b) => !a || (b && b.score > a.score) ? b : a, null);
  if (!best) return null;
  const R = blur(region(Y, best.x, best.y, 32 * u), 0.55 * u);
  const val = (x, y) => { x -= R.x0; y -= R.y0; return x >= 0 && y >= 0 && x < R.w && y < R.h ? R.d[y * R.w + x] : -1; };
  // Extent: where the angular-median profile has climbed back to the background.
  const limit = Math.ceil(Math.max(14, 1.7 * size));
  let q = 1;
  for (; q < limit; q++) {
    const vals = [];
    for (let a = 0; a < 24; a++) {
      const v = val(Math.round(best.x + q * u * Math.cos(a * Math.PI / 12)), Math.round(best.y + q * u * Math.sin(a * Math.PI / 12)));
      if (v >= 0) vals.push(v);
    }
    if (best.bg - median(vals) <= 0.15 * best.depth) break;
  }
  best.hole = Math.min(Math.max(17, 2 * size), Math.max(q + 2.5, 1.5 * best.r / u + 2.5)) * u;
  const pts = [];
  for (const [x, y] of offsets(best.hole, best.hole + 4 * u, 160)) { const v = val(best.x + x, best.y + y); if (v >= 0) pts.push([x, y, v]); }
  best.texture = pts.length < 30 ? 255 : Math.max(0.25, fitPlane(pts).rms);   // how busy the surroundings are
  return best;
}

/**
 * Plan a repair: find a nearby patch whose surroundings match the spot's surroundings
 * (so an edge or gradient running through the spot is continued), then work out exactly
 * which pixels the dust darkened.
 */
function plan(img, s, u, avoid) {
  const [Y, C] = [img.planes[0], img.planes[1] || img.planes[0]];
  const H = Math.round(s.hole), ringW = Math.max(3 * u, 0.3 * H), reach = Math.round(2 * H + 24 * u);
  const A = blur(region(Y, s.x, s.y, reach + H + ringW + 4), 0.55 * u);
  const at = (x, y) => A.d[(y - A.y0) * A.w + x - A.x0];
  const inside = (x, y) => x >= 0 && y >= 0 && x < Y.w && y < Y.ht;
  const others = avoid.filter(o => o !== s && Math.hypot(o.x - s.x, o.y - s.y) < reach + 2 * H + 20 * u);
  const clean = (x, y) => !others.some(o => Math.hypot(o.x - x, o.y - y) < o.hole - 1.5 * u);

  const ring = offsets(H, H + ringW, 170).filter(([x, y]) => inside(s.x + x, s.y + y) && clean(s.x + x, s.y + y));
  const core = offsets(0, H, 90).filter(([x, y]) => inside(s.x + x, s.y + y));
  if (ring.length < 40) return null;
  const n = ring.length;
  let mx = 0, my = 0; for (const [x, y] of ring) { mx += x / n; my += y / n; }
  let xx = 0, yy = 0, xy = 0; for (const [x, y] of ring) { xx += (x - mx) ** 2; yy += (y - my) ** 2; xy += (x - mx) * (y - my); }
  const det = xx * yy - xy * xy;

  function cost(dx, dy) {
    const X = s.x + dx, Yy = s.y + dy;
    let sd = 0, sdd = 0, sxd = 0, syd = 0;
    for (const [x, y] of ring) {
      const px = X + x, py = Yy + y;
      if (px < A.x0 || py < A.y0 || px >= A.x0 + A.w || py >= A.y0 + A.h) return Infinity;
      const d = at(s.x + x, s.y + y) - at(px, py);
      sd += d; sdd += d * d; sxd += d * (x - mx); syd += d * (y - my);
    }
    const b = (sxd * yy - syd * xy) / det, c = (syd * xx - sxd * xy) / det, m = sd / n;
    const rms2 = Math.max(0, (sdd - n * m * m - b * sxd - c * syd) / n);
    // prefer patches that need little brightness/tilt adjustment
    return Math.sqrt(rms2 + (0.12 * m) ** 2 + (0.35 * Math.hypot(b, c) * H) ** 2);
  }
  const mulx = C.sx, muly = C.sy;                          // keep chroma samples aligned
  const stepx = Math.max(1, Math.round(u / mulx)) * mulx, stepy = Math.max(1, Math.round(u / muly)) * muly;
  const cand = [];
  const allowed = (dx, dy) => Math.hypot(dx, dy) >= 1.85 * H && !others.some(o => Math.hypot(o.x - s.x - dx, o.y - s.y - dy) < o.hole + 0.8 * H);
  for (let dy = -Math.floor(reach / stepy) * stepy; dy <= reach; dy += stepy)
    for (let dx = -Math.floor(reach / stepx) * stepx; dx <= reach; dx += stepx) {
      if (Math.hypot(dx, dy) > reach || !allowed(dx, dy)) continue;
      const c = cost(dx, dy);
      if (c < Infinity) cand.push({ dx, dy, c });
    }
  if (!cand.length) return null;
  cand.sort((a, b) => a.c - b.c);
  let top = cand.slice(0, 24);
  if (stepx > mulx || stepy > muly) top = top.slice(0, 10).map(t => {
    let b = t;
    for (let dy = t.dy - stepy; dy <= t.dy + stepy; dy += muly) for (let dx = t.dx - stepx; dx <= t.dx + stepx; dx += mulx) {
      const c = allowed(dx, dy) ? cost(dx, dy) : Infinity;
      if (c < b.c) b = { dx, dy, c };
    }
    return b;
  });
  // The ring can't see what's inside the source patch: reject ones hiding detail of their own.
  for (const t of top) {
    const src = ring.map(([x, y]) => [x, y, at(s.x + t.dx + x, s.y + t.dy + y)]), f = fitPlane(src);
    let ss = 0;
    for (const [x, y] of core) ss += (at(s.x + t.dx + x, s.y + t.dy + y) - f.at(x, y)) ** 2;
    t.total = t.c + Math.max(0, Math.sqrt(ss / core.length) - 1.15 * f.rms);
  }
  top.sort((a, b) => a.total - b.total);
  const best = top[0];
  best.cost = cost(best.dx, best.dy);

  // Predicted clean picture minus actual picture = the dust's shadow.
  const B = H + Math.ceil(ringW), W = 2 * B + 1;
  const pred = blend(Y, s, best, H, ring, u);
  const smooth = blur({ x0: 0, y0: 0, w: W, h: W, d: boxDiff(pred, W, B, H) }, 0.7 * u).d;
  let peak = 0, pk = 0; const rin = Math.max(1.5 * u, 0.6 * s.r);
  for (let y = -B; y <= B; y++) for (let x = -B; x <= B; x++) if (Math.hypot(x, y) <= rin && smooth[(y + B) * W + x + B] > peak) { peak = smooth[(y + B) * W + x + B]; pk = (y + B) * W + x + B; }
  if (!(peak > 0)) return null;
  const thr = Math.max(0.1 * peak, Math.min(0.4 * peak, 1.3 * best.cost));
  const dist = new Float32Array(W * W).fill(1e6), stack = [pk], seen = new Uint8Array(W * W); seen[pk] = 1;
  let area = 0, rim = 0, rimHit = 0;
  while (stack.length) {
    const i = stack.pop(), x = i % W, y = (i / W) | 0;
    dist[i] = 0; area++;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const X = x + a, Yy = y + b, k = Yy * W + X;
      if (X < 0 || Yy < 0 || X >= W || Yy >= W || seen[k] || smooth[k] < thr || Math.hypot(X - B, Yy - B) > H) continue;
      seen[k] = 1; stack.push(k);
    }
  }
  for (let y = -B; y <= B; y++) for (let x = -B; x <= B; x++) {
    const r = Math.hypot(x, y);
    if (r > H - 1.5 * u && r <= H && inside(s.x + x, s.y + y)) { rim++; if (smooth[(y + B) * W + x + B] > 0.35 * peak) rimHit++; }
  }
  chamfer(dist, W);
  const grow = Math.max(2 * u, 0.25 * s.r), feather = Math.max(1.5 * u, 0.25 * s.r);
  const mask = new Float32Array(W * W);
  for (let y = -B; y <= B; y++) for (let x = -B; x <= B; x++) {
    const i = (y + B) * W + x + B;
    let t = Math.min(1, Math.max(0, (grow + feather - dist[i]) / feather));
    t = Math.min(t, Math.max(0, (B - Math.hypot(x, y)) / (B - H + 1e-6)));
    mask[i] = t * t * (3 - 2 * t);
  }
  return { ...best, ring, H, B, W, mask, peak, area: area / u / u, spread: rimHit / Math.max(1, rim) };

  function boxDiff(p, W, B, H) {
    const o = new Float32Array(W * W), raw = region(Y, s.x, s.y, B);
    for (let y = -B; y <= B; y++) for (let x = -B; x <= B; x++) {
      const px = s.x + x, py = s.y + y;
      if (inside(px, py) && Math.hypot(x, y) <= B) o[(y + B) * W + x + B] = p(px, py) - raw.d[(py - raw.y0) * raw.w + px - raw.x0];
    }
    return o;
  }
}

function chamfer(d, W) {
  const a = 1, b = Math.SQRT2;
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; let v = d[i];
    if (x) v = Math.min(v, d[i - 1] + a);
    if (y) { v = Math.min(v, d[i - W] + a); if (x) v = Math.min(v, d[i - W - 1] + b); if (x < W - 1) v = Math.min(v, d[i - W + 1] + b); }
    d[i] = v;
  }
  for (let y = W - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; let v = d[i];
    if (x < W - 1) v = Math.min(v, d[i + 1] + a);
    if (y < W - 1) { v = Math.min(v, d[i + W] + a); if (x) v = Math.min(v, d[i + W - 1] + b); if (x < W - 1) v = Math.min(v, d[i + W + 1] + b); }
    d[i] = v;
  }
}

/**
 * Returns f(px,py) = the replacement value for a sample of `plane`: the source patch's own
 * pixels (real grain, not synthetic) plus a smooth correction that makes it meet the
 * surroundings on every side.
 */
function blend(plane, s, t, H, ring, u) {
  const { sx, sy } = plane, cx = s.x / sx, cy = s.y / sy, ox = t.dx / sx, oy = t.dy / sy;
  const half = Math.max(Math.abs(ox), Math.abs(oy)) + 2 * H / Math.min(sx, sy) + 4;
  const raw = region(plane, cx, cy, half), A = blur(raw, Math.max(0.4, 0.8 * u / Math.max(sx, sy)));
  const get = (r, x, y) => r.d[Math.min(r.h - 1, Math.max(0, y - r.y0)) * r.w + Math.min(r.w - 1, Math.max(0, x - r.x0))];
  const pts = ring.map(([x, y]) => {
    const px = Math.floor((s.x + x) / sx), py = Math.floor((s.y + y) / sy);
    return [px, py, get(A, px, py) - get(A, px + ox, py + oy)];
  });
  // Where an edge crosses the surroundings, a fraction of a pixel of misalignment looks like a
  // big brightness or colour difference. Give those points no say, or they would tint the repair.
  let f = fitPlane(pts);
  for (let i = 0; i < 4; i++) {
    const err = pts.map(([x, y, v]) => Math.abs(v - f.at(x, y))), scale = Math.max(0.5, 2 * median(err));
    pts.forEach((p, j) => { p[3] = 1 / (1 + (err[j] / scale) ** 4); });
    f = fitPlane(pts);
  }
  const res = pts.map(([x, y, v, w]) => [x * sx, y * sy, v - f.at(x, y), w]);
  return (px, py) => {
    let a = 0, w = 0;
    for (const [x, y, r, c] of res) { const d2 = (x - px * sx) ** 2 + (y - py * sy) ** 2 + u * u, k = c / (d2 * d2); a += r * k; w += k; }
    return get(raw, px + ox, py + oy) + f.at(px, py) + a / w;
  };
}

function apply(img, s, p, u) {
  const { B, W, mask } = p;
  // Colour normally comes from the source patch, like brightness. But beside a strong colour edge
  // (a red tail fin against cloud) that can tint the repair. Dust hardly shifts colour, so there
  // each pixel's own colour tells which side of the edge it is on, and it is evened out with the
  // surroundings on that side only.
  const around = img.planes.map((c, i) => {
    if (!i) return null;
    const R = region(c, s.x / c.sx, s.y / c.sy, B / Math.min(c.sx, c.sy) + 1);
    return p.ring.map(([x, y]) => {
      const px = Math.floor((s.x + x) / c.sx), py = Math.floor((s.y + y) / c.sy);
      return [px, py, R.d[Math.min(R.h - 1, Math.max(0, py - R.y0)) * R.w + Math.min(R.w - 1, Math.max(0, px - R.x0))]];
    });
  });
  const colourEdge = around.some(r => r && fitPlane(r).rms > 5);
  // Build every plane's change first, then commit.
  const jobs = img.planes.map((plane, pi) => {
    const { sx, sy } = plane, own = pi > 0 && colourEdge, f = own ? null : blend(plane, s, p, p.H, p.ring, u);
    const x0 = Math.max(0, Math.floor((s.x - B) / sx)), y0 = Math.max(0, Math.floor((s.y - B) / sy));
    const x1 = Math.min(plane.w - 1, Math.ceil((s.x + B) / sx)), y1 = Math.min(plane.ht - 1, Math.ceil((s.y + B) / sy));
    const w = x1 - x0 + 1, h = y1 - y0 + 1, cur = plane.read(x0, y0, w, h), delta = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let m = 0;                                           // mean mask over the sample's footprint
      for (let j = 0; j < sy; j++) for (let i = 0; i < sx; i++) {
        const mx = (x0 + x) * sx + i - s.x + B, my = (y0 + y) * sy + j - s.y + B;
        if (mx >= 0 && my >= 0 && mx < W && my < W) m += mask[my * W + mx];
      }
      m /= sx * sy;
      if (m > 0.004) {
        const old = cur[y * w + x];
        if (own) {
          let sum = 0, wt = 0;
          for (const [rx, ry, c] of around[pi]) {
            const d2 = ((rx - x0 - x) * sx) ** 2 + ((ry - y0 - y) * sy) ** 2 + u * u, k = Math.exp(-((c - old) ** 2) / 72) / d2;
            sum += k * c; wt += k;
          }
          if (wt > 1e-9) delta[y * w + x] = m * (sum / wt - old);
        } else delta[y * w + x] = m * (Math.min(255, Math.max(0, f(x0 + x, y0 + y))) - old);
      }
    }
    return [plane, x0, y0, w, h, delta];
  });
  let blocks = 0;
  for (const [plane, ...a] of jobs) blocks += plane.applyDelta(...a);
  return blocks;
}

const VIEWS = {
  0: (x, y) => [x, y],
  90: (x, y) => [1079 - y, x],                             // photo already turned clockwise
  270: (x, y) => [y, 1619 - x],
};

/** The f-number the camera recorded, or null. */
function aperture(img) {
  for (const s of img.segments) {
    if (!s || s[1] !== 0xE1 || s.length < 20 || s[4] !== 0x45 || s[5] !== 0x78) continue;
    try {
      const v = new DataView(s.buffer, s.byteOffset + 10, s.length - 10), le = v.getUint16(0) === 0x4949;
      const find = (d, tag) => { for (let i = 0; i < v.getUint16(d, le); i++) if (v.getUint16(d + 2 + i * 12, le) === tag) return v.getUint32(d + 10 + i * 12, le); };
      const at = find(find(v.getUint32(4, le), 0x8769), 0x829D), n = v.getUint32(at, le) / v.getUint32(at + 4, le);
      if (n >= 1 && n <= 90) return n;
    } catch { /* absent or damaged: work it out from the picture */ }
  }
  return null;
}

/** How much better a reading fits a speck of contrast p than no speck at all. */
function support(o, p) {
  if (!o) return 0;
  // The search picks the darkest place in reach, so even with no speck it finds a little.
  // The logarithm keeps one odd reading (scenery in the way) from outvoting the rest.
  const n = o.noise, miss = (q, sd) => Math.log1p(((o.contrast - Math.hypot(q, 0.8 * n)) / sd) ** 2);
  return (miss(0, Math.hypot(n, 0.003)) - miss(p, Math.hypot(n, 0.12 * p, 0.003))) / (1 + (20 * n) ** 2);
}

/**
 * Find the shadow size (and picture contrast) that best explains all the specks at
 * once, against the alternative that no dust shows. Specks lost in texture hardly count.
 */
function fit(Y, spots, u, fnum) {
  const sample = spots.map(s => [s, probe(Y, s, u, PROBES)]);
  let best = { score: -Infinity };
  for (const size of RADII) {
    const prior = fnum ? -Math.min(8, Math.log(size * fnum / SHADOW) ** 2 / 0.18) : 0;
    const light = sample.map(([s]) => PROBES.map(r0 => predict(s.area, size, r0)));
    for (const tone of [0.5, 0.62, 0.78, 1, 1.25, 1.55, 1.9]) {
      let score = prior - Math.log(tone) ** 2 / 0.4, votes = 0;
      sample.forEach(([, seen], k) => {
        const gain = seen.reduce((sum, o, i) => sum + support(o, tone * light[k][i]), 0);
        score += gain;
        if (gain > 2) votes++;
      });
      if (score > best.score) best = { score, size, tone, votes };
    }
  }
  return best;
}
/**
 * The specks sit a little in front of the sensor, so light from a different lens or zoom, arriving
 * at a different slant, shifts their shadows outward or inward: not at all in the centre, by up to
 * several px in the corners. Find the stretch that lines the map up with this photo.
 */
function align(Y, place, u, f) {
  const r0 = probeSize(f.size), far = place(1 + 8 * 0.002), light = far.map(s => predict(s.area, f.size));
  const around = place(1).map((s, i) => surroundings(Y, s, u, r0, 1.5 + Math.hypot(s.x - far[i].x, s.y - far[i].y) / u));
  let best = { score: -Infinity };
  for (let k = -8; k <= 8; k++) {
    const z = 1 + k * 0.002;
    let score = -0.02 * k * k;
    place(z).forEach((s, i) => { score += support(probe(Y, s, u, [r0], 1.5, around[i])[0], f.tone * light[i]); });
    if (score > best.score) best = { score, z };
  }
  return best.z;
}
const visible = (s, u) => cfg.minContrast * Math.max(1, 3.2 * u / s.r);

/** Decide which spots are really visible in this photo. */
function detect(img, map) {
  const ratio = Math.max(img.width, img.height) / Math.min(img.width, img.height);
  if (Math.abs(ratio - ASPECT) > 0.015) return { skipped: 'cropped (not 3:2), so dust positions don’t line up', spots: [], all: [] };
  if (Math.max(img.width, img.height) < 1000) return { skipped: 'too small to check reliably', spots: [], all: [] };
  // Looking for dust needs no more detail than the map has, so big photos are judged at a reduced
  // size (w, h, u and all positions below). Repairs are made at full size.
  const full = Math.max(img.width, img.height) / REF, fnum = aperture(img);
  let k = 1; while (k < 8 && full / k >= 2) k *= 2;
  let Y = reduced(img.planes[0], k);
  const u = full / k, w = img.width / k, h = img.height / k, up = v => (v + 0.5) * k - 0.5;
  let best = null;
  for (const v of img.width >= img.height ? [0] : [90, 270]) {
    const place = z => map.map(([x, y, area]) => {
      const [a, b] = VIEWS[v](x, y), at = (p, size) => Math.max(0, Math.min(size - 1, size / 2 + ((p + 0.5) * u - size / 2) * z - 0.5));
      return { x: at(a, w), y: at(b, h), area };
    });
    const f = fit(Y, place(1), u, fnum);
    if (!best || f.score > best.f.score) best = { f, place };
  }
  let { f, place } = best, places = place(1);
  const all = places.map(p => ({ mapX: up(p.x), mapY: up(p.y), area: p.area })), spots = [];
  if (f.score < cfg.evidence || f.votes < 2) { all.forEach(s => { s.why = 'dust not showing in this photo'; }); return { spots, all, u: full, shadow: null, fnum }; }
  f.stretch = align(Y, place, u, f);
  places = place(f.stretch);
  const judge = (s, i) => {
    const m = measure(Y, places[i], u, f.size);
    if (!m) { s.why = 'at the edge of the frame'; return; }
    Object.assign(s, m);
    if (s.contrast < visible(s, u) || s.depth < cfg.minLevels) { s.why = 'not visible'; return; }
    const rel = s.contrast / Math.min(0.9, f.tone * predict(s.area, f.size)), clear = s.depth / s.texture;
    if (rel < 0.35 || rel > 3) { s.why = 'not dust-like'; return; }
    // Next to an edge, texture alone can't decide, but the right darkness for this photo can.
    const expected = rel > 0.55 && rel < 1.8;
    const whole = Math.min(s.x, s.y, w - 1 - s.x, h - 1 - s.y) >= s.r;
    if (clear < cfg.clear && (!expected || s.contrast < cfg.overNoise * s.grain)) { s.why = 'hidden by texture'; return; }
    s.confident = clear >= cfg.clear && whole;
    s.need = s.confident ? 3 : expected ? 3.8 : 4.5;       // how far the shadow must stand clear of the patch mismatch
    s.x = Math.round(up(s.x)); s.y = Math.round(up(s.y)); s.r *= k; s.hole *= k;
    spots.push(s);
  };
  all.forEach(judge);
  // Specks close together spoil each other's surroundings: once one is repaired, look again at the rest.
  const again = fixed => {
    spots.length = 0;
    Y = reduced(img.planes[0], k);
    all.forEach((s, i) => {
      if (!s.fixed && fixed.some(o => Math.hypot(o.x - up(places[i].x), o.y - up(places[i].y)) < 2 * o.hole + 4 * full)) { delete s.why; judge(s, i); }
    });
    return spots;
  };
  return { spots, all, u: full, fnum, shadow: f, again };
}

/** bytes in -> { bytes, spots, skipped? }. With nothing to repair, returns the input itself. */
function clean(bytes, map = DUST) {
  const img = J.decode(bytes), found = detect(img, map), fixed = [];
  for (let pass = 0; pass < 2; pass++) {
    const queue = (pass ? found.again(fixed) : found.spots).slice().sort((a, b) => b.depth * b.r - a.depth * a.r), pending = queue.slice();
    for (const s of queue) {
      const p = plan(img, s, found.u, pending);
      const reach = p && p.peak / Math.max(p.cost, 0.25);
      if (!p) s.why = 'no clean patch nearby';
      else if (reach < s.need || p.cost > cfg.maxMismatch) s.why = 'hidden by texture';
      else if (p.spread > 0.2) s.why = 'not a compact spot';
      else if (apply(img, s, p, found.u)) { s.fixed = true; s.plan = p; fixed.push(s); pending.splice(pending.indexOf(s), 1); }
    }
    if (!fixed.length) break;
  }
  return {
    bytes: fixed.length ? J.encode(img) : bytes,
    width: img.width, height: img.height, skipped: found.skipped, shadow: found.shadow, fnum: found.fnum, all: found.all,
    spots: fixed.map(s => ({ x: s.x, y: s.y, r: s.hole })),
  };
}

const api = { clean, DUST, cfg };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Dust = api;
})(typeof self !== 'undefined' ? self : this);
