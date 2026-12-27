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
 * The dust map: [x, y, strength] on a 1620 x 1080 landscape frame, scaled to each photo.
 * Strength is how much light the spot blocks (%) at a small aperture. Built from two sky photos and
 * two f/22 shots of a white wall; wall-only spots had to show in both.
 * Got new dust? Add a line. Had the sensor cleaned? Delete the ones that went away.
 */
const REF = 1620, ASPECT = 1.5;
const DUST = [
  [576, 517, 24.7], [396, 306, 23], [1498, 1048, 20.7], [199, 223, 18.5], [347, 179, 18.4], [1612, 231, 12.4],
  [745, 105, 12.2], [1601, 698, 11.2], [485, 1031, 10.8], [383, 104, 10.7], [69, 343, 9.3], [1117, 890, 8.7],
  [141, 732, 8.3], [1304, 920, 8.2], [744, 948, 7.6], [1052, 271, 6.8], [1556, 1014, 6.7], [584, 42, 6.6],
  [73, 960, 6.6], [116, 687, 6.5], [557, 0, 6.4], [926, 24, 6.3], [551, 92, 6.2], [748, 312, 6],
  [124, 922, 5.9], [642, 26, 5.8], [780, 223, 5.7], [136, 1056, 5.7], [963, 564, 5.6], [656, 10, 5.5],
  [1021, 1041, 5.5], [231, 250, 5.4], [1568, 248, 5.3], [80, 424, 5.2], [1507, 647, 5.2], [445, 0, 5.1],
  [246, 604, 5.1], [1109, 51, 4.7], [787, 152, 4.7], [895, 188, 4.7], [138, 101, 4.7], [90, 1016, 4.7],
  [345, 898, 4.6], [789, 50, 4.5], [997, 103, 4.5], [1295, 14, 4.4], [1042, 137, 4.4], [1362, 594, 4.4],
  [645, 159, 4.3], [1044, 44, 4.1], [939, 80, 4.1], [1370, 33, 4], [605, 122, 4], [775, 271, 4],
  [387, 112, 4], [791, 238, 3.8], [1106, 224, 3.7], [1212, 282, 3.7], [360, 162, 3.6], [1063, 36, 3.6],
  [1497, 741, 3.6], [634, 34, 3.4], [568, 140, 3.4], [951, 140, 3.4], [399, 292, 3.4], [1405, 152, 3.4],
  [1147, 175, 3.2], [1147, 42, 3.1], [424, 77, 3], [1177, 205, 3], [1245, 52, 2.8], [1083, 175, 2.8],
  [1215, 387, 2.7], [720, 74, 2.6], [416, 88, 2.6], [1270, 41, 2.5], [171, 197, 2.5], [1010, 399, 2.5],
  [1280, 356, 2.5], [587, 613, 2.5], [1134, 119, 2.4], [1042, 220, 2.4], [1364, 20, 2.3], [740, 21, 2.2],
  [933, 202, 2.2], [582, 297, 2.2], [484, 27, 2.1], [944, 394, 2.1], [773, 30, 2], [728, 160, 2],
  [1117, 187, 2], [765, 202, 2], [1458, 107, 2], [594, 133, 1.9], [598, 291, 1.8], [848, 55, 1.7],
  [718, 261, 1.7], [715, 301, 1.5], [638, 322, 1.5], [849, 339, 1.5],
];

const cfg = {
  drift: 4,            // px (at 1620 wide) a spot may sit from its mapped position
  minContrast: 0.009,  // fainter than this is invisible, so left alone
  minLevels: 1.2,      // same, in 8-bit levels
  clear: 3.5,          // spot depth must exceed surrounding texture by this factor
  maxMismatch: 5,      // if the best patch nearby still differs by this many levels, it's too busy to judge
  clearNoPeers: 6,     // ...or this, when no other spot in the photo can vouch for it
};

const median = a => { const s = Float64Array.from(a).sort(); return s.length ? s[s.length >> 1] : 0; };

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

const SIZES = [1.8, 2.8, 4.2, 6, 8.5];               // blob radii to try, px at 1620 wide

/** Find the best dark blob near a mapped position and describe it. `size` narrows the radii tried. */
function measure(Y, spot, u, size) {
  const R = blur(region(Y, spot.x, spot.y, 34 * u), 0.55 * u);
  const val = (x, y) => { x -= R.x0; y -= R.y0; return x >= 0 && y >= 0 && x < R.w && y < R.h ? R.d[y * R.w + x] : -1e9; };
  const X = Math.round(spot.x), Yc = Math.round(spot.y), step = Math.max(1, Math.round(u)), D = (size ? 0.75 : 1) * cfg.drift * u;
  let best = null;
  for (const r0 of SIZES) {
    if (size && (r0 < 0.6 * size || r0 > 1.55 * size)) continue;
    const r = r0 * u, core = offsets(0, r, 60), ring = offsets(1.7 * r + 2 * u, 1.7 * r + 5.5 * u, 90);
    for (let dy = -Math.floor(D / step) * step; dy <= D; dy += step) for (let dx = -Math.floor(D / step) * step; dx <= D; dx += step) {
      const cx = X + dx, cy = Yc + dy;
      if (cx < 0 || cy < 0 || cx >= Y.w || cy >= Y.ht) continue;
      let s = 0, n = 0;
      for (const [x, y] of core) { const v = val(cx + x, cy + y); if (v > -1e8) { s += v; n++; } }
      const around = [];
      for (const [x, y] of ring) { const v = val(cx + x, cy + y); if (v > -1e8) around.push(v); }
      const bg = median(around), depth = bg - s / n;
      const score = depth * r0 ** 0.8 * (1 - 0.03 * Math.hypot(dx, dy) / u);
      if (!best || score > best.score) best = { score, x: cx, y: cy, r, bg, depth };
    }
  }
  // Extent: where the angular-median profile has climbed back to the background.
  const prof = [];
  for (let q = 0; q <= 24; q++) {
    const rad = q * u, vals = [];
    for (let a = 0; a < 24; a++) {
      const v = val(Math.round(best.x + rad * Math.cos(a * Math.PI / 12)), Math.round(best.y + rad * Math.sin(a * Math.PI / 12)));
      if (v > -1e8) vals.push(v);
    }
    prof.push(best.bg - median(vals));
  }
  let q = 1; while (q < 14 && prof[q] > 0.15 * best.depth) q++;
  best.hole = Math.min(17 * u, Math.max(q + 2.5, 1.5 * best.r / u + 2.5) * u);
  const pts = [];
  for (const [x, y] of offsets(best.hole, best.hole + 4 * u, 160)) { const v = val(best.x + x, best.y + y); if (v > -1e8) pts.push([x, y, v]); }
  best.texture = Math.max(0.25, fitPlane(pts).rms);        // how busy the surroundings are
  best.contrast = best.depth / Math.max(16, best.bg);
  best.strength = spot.strength;
  best.mapX = spot.x; best.mapY = spot.y;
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

function inspect(img, view, map) {
  const Y = img.planes[0], u = Math.max(img.width, img.height) / REF;
  const spots = map.map(([x, y, strength]) => {
    const [a, b] = VIEWS[view](x, y);
    return { x: Math.min(img.width - 1, (a + 0.5) * u - 0.5), y: Math.min(img.height - 1, (b + 0.5) * u - 0.5), strength };
  });
  let all = spots.map(s => measure(Y, s, u));
  // How strongly does dust show in this photo overall? (Depends on aperture.) Let the strongest
  // spots that sit on plain surroundings vote, including those that turn out to be invisible.
  const seen = s => s.depth >= cfg.clear * s.texture && s.contrast >= visible(s, u) && s.depth >= cfg.minLevels;
  // Spots cut by the frame edge are left out: half their surroundings are missing.
  const whole = s => Math.min(s.x, s.y, img.width - 1 - s.x, img.height - 1 - s.y) >= s.r;
  const pick = () => all.filter(s => whole(s) && s.texture / Math.max(16, s.bg) < 0.012).sort((a, b) => b.strength - a.strength).slice(0, 11);
  // The aperture blurs every speck in a photo alike, so the clearest ones reveal the size to
  // look for. That stops nearby scenery from passing as an oversized spot.
  const sizes = pick().filter(seen).slice(0, 7).map(s => s.r / u);
  if (sizes.length >= 2) all = spots.map(s => measure(Y, s, u, median(sizes)));
  const jury = pick();
  const ratios = jury.map(s => seen(s) ? s.contrast * 100 / s.strength : 0);
  const votes = ratios.filter(r => r > 0);
  // null = too few plain areas to tell; 0 = plain areas are there and the dust is not showing
  const gain = jury.length < 3 ? null : votes.length < 2 ? 0 : median(ratios) || 0.8 * median(votes);
  return { all, gain, u, whole };
}
const visible = (s, u) => cfg.minContrast * Math.max(1, 3.2 * u / s.r);

/** Decide which spots are really visible in this photo. */
function detect(img, map) {
  const ratio = Math.max(img.width, img.height) / Math.min(img.width, img.height);
  if (Math.abs(ratio - ASPECT) > 0.015) return { skipped: 'cropped (not 3:2), so dust positions don’t line up', spots: [] };
  if (Math.max(img.width, img.height) < 1000) return { skipped: 'too small to check reliably', spots: [] };
  const views = img.width >= img.height ? [0] : [90, 270];
  let best = null;
  for (const v of views) {
    const { all, gain, u, whole } = inspect(img, v, map);
    const spots = [];
    for (const s of all) {
      if (gain === 0) { s.why = 'dust not showing in this photo'; continue; }
      if (s.contrast < visible(s, u) || s.depth < cfg.minLevels) { s.why = 'not visible'; continue; }
      const rel = gain ? s.contrast * 100 / s.strength / gain : 1;
      const clear = s.depth / s.texture;
      if (s.contrast * 100 > 2 * s.strength || (gain ? rel < 0.3 || rel > 3.5 : clear < cfg.clearNoPeers)) { s.why = 'not dust-like'; continue; }
      // Next to an edge, texture alone can't decide, but the right depth for this photo can.
      const expected = gain && rel > 0.55 && rel < 1.8;
      if (clear < cfg.clear && !expected) { s.why = 'hidden by texture'; continue; }
      s.confident = clear >= cfg.clear && whole(s);
      s.need = s.confident ? 3 : expected ? 3.8 : 4.5;     // how far the shadow must stand clear of the patch mismatch
      spots.push(s);
    }
    const score = spots.filter(s => s.confident).reduce((a, s) => a + Math.min(s.strength, 8), 0);
    if (!best || score > best.score) best = { spots, all, gain, u, score, view: v };
  }
  if (views.length > 1 && best.spots.filter(s => s.confident).length < 2) best.spots = [];
  return best;
}

/** bytes in -> { bytes, spots, skipped? }. With nothing to repair, returns the input itself. */
function clean(bytes, map = DUST) {
  const img = J.decode(bytes), found = detect(img, map), fixed = [];
  const queue = found.spots.sort((a, b) => b.depth * b.r - a.depth * a.r), pending = queue.slice();
  for (const s of queue) {
    const p = plan(img, s, found.u, pending);
    const reach = p && p.peak / Math.max(p.cost, 0.25);
    if (!p) s.why = 'no clean patch nearby';
    else if (reach < s.need || p.cost > cfg.maxMismatch) s.why = 'hidden by texture';
    else if (p.spread > 0.2) s.why = 'not a compact spot';
    else if (apply(img, s, p, found.u)) { s.fixed = true; s.plan = p; fixed.push(s); pending.splice(pending.indexOf(s), 1); }
  }
  return {
    bytes: fixed.length ? J.encode(img) : bytes,
    width: img.width, height: img.height, skipped: found.skipped, gain: found.gain, all: found.all,
    spots: fixed.map(s => ({ x: s.x, y: s.y, r: s.hole })),
  };
}

const api = { clean, DUST, cfg };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Dust = api;
})(typeof self !== 'undefined' ? self : this);
