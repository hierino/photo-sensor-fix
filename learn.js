/*
 * Works out a new dust pattern from ordinary photos, the way the first one was worked out by hand.
 *
 * Scenery moves from photo to photo, dust does not. So:
 *   1. survey:  in each photo, how much darker is every place than the ring around it, compared with how
 *               much that varies nearby? Busy scenery is left out: dust would not show there anyway.
 *   2. combine: line the photos up with each other (each lens stretches the pattern a little), add them up,
 *               and pick the places that stay dark. How many would turn up by chance? Counted by adding the
 *               photos up wrongly shifted, and by looking for bright places, which dust never makes.
 *   3. probe:   go back to the photos and measure every candidate with discs of several sizes.
 *   4. solve:   find the one set of speck sizes, and one shadow size per photo, that explains all of that at
 *               once. Candidates that some photos show and others, just as clear, do not are not dust.
 *
 * Each step is a plain function, so that the page can run it in a worker. learn() runs them all.
 */
(function (root) {
'use strict';
const node = typeof module !== 'undefined' && module.exports;
const J = node ? require('./jpeg.js') : root.DustJpeg, Dust = node ? require('./dust.js') : root.Dust;
const { REF, ASPECT, SHADOW, PROBES, View, aperture, shade, predict, probe: look, probeSize, support, middle, median, hypot, clamp } = Dust.parts;
const W = REF, H = REF / ASPECT, CELL = 10, CW = W / CELL, CH = H / CELL, NONE = -128, STEPS = 12;   // STEPS: of a stored z value, per unit

const cfg = {
  busy: 0.75,          // % of contrast: where discs vary more than this from place to place, dust cannot be told from scenery
  most: 60,            // photos kept to work with, the most telling ones
  stretch: 0.012,      // how much more or less than usual a lens may stretch the pattern
  /* share: how many of the candidates may be there by chance; least: how clear each must be. A missed speck is worse than
     one too many, which is repaired only where a photo shows it. So be generous, above all on a sensor with a lot of dust. */
  dusty: { from: 40, share: 0.8, least: 2.7 },             // from this many plain specks
  usual: { share: 0.5, least: 3 },
  apart: 4,            // px between two specks
  sure: 3,             // evidence (log-likelihood) for a speck, all photos together
  smallest: 0.24,      // specks smaller than this are never seen
  specks: 700,
  firm: { clear: 5, sure: 10, photos: 3, least: 3 },       // a pattern has at least this many specks that are beyond doubt. A sensor without dust gives none or one
  plain: 4,            // a place has been seen if a speck of this area, a middling one, would have stood out there
};
/** For each column (or row) of the frame, the column (or row) of cells it is in. */
const CELLS = Uint8Array.from({ length: W }, (_, i) => i / CELL);

/* ---- 1. survey ---- */

/** Brightness as 100 x its logarithm (so differences are in %), on the pattern's own frame. blind: share of each cell too dark or too bright to show dust. */
function shrink(plane) {
  const L = new Float32Array(W * H), sum = new Float32Array(W * H), blind = new Float32Array(CW * CH), fx = plane.w / W, fy = plane.ht / H, STRIP = 64;
  const ahead = new Float64Array(plane.w + 1), row = new Float32Array(W), end = Float64Array.from({ length: W + 1 }, (_, x) => Math.min(plane.w, x * fx));
  for (let y0 = 0; y0 < plane.ht; y0 += STRIP) {
    const h = Math.min(STRIP, plane.ht - y0), d = plane.read(0, y0, plane.w, h);
    for (let j = 0; j < h; j++) {
      for (let x = 0, o = j * plane.w; x < plane.w; x++) ahead[x + 1] = ahead[x] + d[o + x];
      const upTo = v => { const i = Math.min(plane.w - 1, v | 0); return ahead[i] + (v - i) * (ahead[i + 1] - ahead[i]); };
      for (let x = 0, a = 0; x < W; x++) { const b = upTo(end[x + 1]); row[x] = (b - a) / fx; a = b; }
      const y = y0 + j;
      for (let Y = Math.floor(y / fy); Y < H && Y * fy < y + 1; Y++) {              // the rows this one is part of
        const part = Math.min(y + 1, (Y + 1) * fy) - Math.max(y, Y * fy);
        if (part > 1e-9) for (let x = 0, o = Y * W; x < W; x++) sum[o + x] += row[x] * part / fy;
      }
    }
  }
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    const v = sum[i];
    if (v > 251 || v < 10) blind[CELLS[y] * CW + CELLS[x]] += 1 / (CELL * CELL);
    L[i] = 100 * Math.log(Math.max(0, v) + 4);
  }
  return { L, blind };
}

/** For every place: how much brighter (%) is the ring around it than the disc of radius r on it? */
function contrast(L, r) {
  const outer = 1.7 * r + 5, inner = 1.7 * r + 1.5, q = Math.floor(outer), S = new Float64Array((W + 1) * H), c = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0, o = y * (W + 1), i = y * W; x < W; x++) S[o + x + 1] = S[o + x] + L[i + x];
  const half = (R, y) => Math.abs(y) > R ? -1 : Math.floor(Math.sqrt(R * R - y * y));
  const rows = [];                                         // per row: half-widths of the disc, the ring's hole and the ring
  let nc = 0, nr = 0;
  for (let y = -q; y <= q; y++) {
    const t = { y, a: half(r, y), b: half(inner - 1e-9, y), c: half(outer, y) }; rows.push(t);
    nc += t.a + t.a + 1 > 0 ? 2 * t.a + 1 : 0; nr += 2 * t.c + 1 - (t.b < 0 ? 0 : 2 * t.b + 1);
  }
  for (let y = q; y < H - q; y++) {
    const out = y * W;
    for (const { y: dy, a, b, c: e } of rows) {            // the disc lies inside the hole, and the hole inside the ring
      const o = (y + dy) * (W + 1);
      if (a >= 0) for (let x = q; x < W - q; x++) c[out + x] += (S[o + x + e + 1] - S[o + x - e] - (S[o + x + b + 1] - S[o + x - b])) / nr - (S[o + x + a + 1] - S[o + x - a]) / nc;
      else if (b >= 0) for (let x = q; x < W - q; x++) c[out + x] += (S[o + x + e + 1] - S[o + x - e] - (S[o + x + b + 1] - S[o + x - b])) / nr;
      else for (let x = q; x < W - q; x++) c[out + x] += (S[o + x + e + 1] - S[o + x - e]) / nr;
    }
  }
  /* At the edges part of the ring is missing. What is left is off-centre, so a sky that gets darker towards the edge would look like dust: allow for that slope. */
  const D = 16, near = 24;
  const mean = (x0, y0, x1, y1) => { x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W, x1); y1 = Math.min(H, y1); let s = 0; for (let y = y0; y < y1; y++) s += S[y * (W + 1) + x1] - S[y * (W + 1) + x0]; return s / ((x1 - x0) * (y1 - y0)); };
  const top = [], bottom = [], left = [], right = [];
  for (let x = 0; x < W; x++) {
    top.push((mean(x - near, D, x + near, 2 * D) - mean(x - near, 0, x + near, D)) / D);
    bottom.push((mean(x - near, H - D, x + near, H) - mean(x - near, H - 2 * D, x + near, H - D)) / D);
  }
  for (let y = 0; y < H; y++) {
    left.push((mean(D, y - near, 2 * D, y + near) - mean(0, y - near, D, y + near)) / D);
    right.push((mean(W - D, y - near, W, y + near) - mean(W - 2 * D, y - near, W - D, y + near)) / D);
  }
  const edge = (x, y) => {
    let sc = 0, kc = 0, xc = 0, yc = 0, sr = 0, kr = 0, xr = 0, yr = 0;
    for (const t of rows) {
      const Y = y + t.y; if (Y < 0 || Y >= H) continue;
      const o = Y * (W + 1);
      if (t.a >= 0) {
        const lo = Math.max(0, x - t.a), hi = Math.min(W - 1, x + t.a), k = hi - lo + 1;
        sc += S[o + hi + 1] - S[o + lo]; kc += k; xc += k * ((lo + hi) / 2 - x); yc += k * t.y;
      }
      for (let side = t.b < 0 ? 1 : 0; side < 2; side++) {  // left and right of the hole, or straight across
        const lo = Math.max(0, side && t.b >= 0 ? x + t.b + 1 : x - t.c), hi = Math.min(W - 1, side ? x + t.c : x - t.b - 1), k = hi - lo + 1;
        if (k > 0) { sr += S[o + hi + 1] - S[o + lo]; kr += k; xr += k * ((lo + hi) / 2 - x); yr += k * t.y; }
      }
    }
    const gx = x < q ? left[y] : x >= W - q ? right[y] : 0, gy = y < q ? top[x] : y >= H - q ? bottom[x] : 0;
    return sr / kr - sc / kc - gx * (xr / kr - xc / kc) - gy * (yr / kr - yc / kc);
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (y >= q && y < H - q && x === q) x = W - q;
    c[y * W + x] = edge(x, y);
  }
  return c;
}

/** Blur a grid of cells. */
function soften(a, w, h, sigma) {
  const n = Math.ceil(3 * sigma), K = Array.from({ length: 2 * n + 1 }, (_, i) => Math.exp(-((i - n) ** 2) / (2 * sigma * sigma)));
  const pass = (src, dx, dy) => src.map((_, i) => { const x = i % w, y = i / w | 0; let s = 0, k = 0; for (let j = -n; j <= n; j++) { const X = x + j * dx, Y = y + j * dy; if (X >= 0 && Y >= 0 && X < w && Y < h) { s += src[Y * w + X] * K[j + n]; k += K[j + n]; } } return s / k; });
  return pass(pass(a, 1, 0), 0, 1);
}
/** The median of the cells around each one, which a big speck, being smaller than that, cannot move much. */
function usual(a) {
  const near = new Float64Array(49);
  return a.map((_, i) => {
    const x = i % CW, y = i / CW | 0; let n = 0;
    for (let Y = Math.max(0, y - 3); Y <= Math.min(CH - 1, y + 3); Y++) for (let X = Math.max(0, x - 3); X <= Math.min(CW - 1, x + 3); X++) near[n++] = a[Y * CW + X];
    return middle(near, n);
  });
}
/** For each column (or row): the cell whose middle it is past, out of n, and how far it is on the way to the next. */
const steps = n => { const at = new Uint8Array(n * CELL), part = new Float64Array(n * CELL); for (let x = 0; x < at.length; x++) { const X = clamp((x + 0.5) / CELL - 0.5, 0, n - 1); at[x] = Math.min(n - 2, X | 0); part[x] = X - at[x]; } return { at, part }; };
const ACROSS = steps(CW), DOWN = steps(CH);
/** A value between the middles of cells. */
const between = (a, x, y) => {
  const u = ACROSS.part[x], v = DOWN.part[y], o = DOWN.at[y] * CW + ACROSS.at[x];
  return (a[o] * (1 - u) + a[o + 1] * u) * (1 - v) + (a[o + CW] * (1 - u) + a[o + CW + 1] * u) * v;
};

/** What the scenery looks like in rough outline, cell by cell, to recognise the same view taken twice. */
function outline(L) {
  const scene = new Float32Array(CW * CH);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) scene[CELLS[y] * CW + CELLS[x]] += L[y * W + x] / (CELL * CELL);
  const broad = soften(scene, CW, CH, 2); for (let i = 0; i < scene.length; i++) scene[i] -= broad[i];
  return scene;
}
/** Where a photo shows something the size of a shadow of radius R: z (contrast over its usual variation nearby), and what goes into it. L, blind: from shrink(). smooth: may correct how rough the cells are, before that variation is worked out. */
function layer(L, blind, R, smooth) {
  const r = Math.min(8, probeSize(R)), c = contrast(L, r), rough = new Float32Array(CW * CH);
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) rough[CELLS[y] * CW + CELLS[x]] += Math.sqrt(Math.abs(c[i])) / (CELL * CELL);
  smooth?.(c, rough, blind, R, r);
  /* The usual size of c around here (a mean of roots is steadier than a mean square). A big speck must not count as noise itself, hence the limit. */
  const around = soften(usual(rough), CW, CH, 0.8), noise = soften(rough, CW, CH, 1.4).map((v, i) => Math.max(0.06, Math.min(v, 1.6 * around[i]) ** 2 / 0.676));
  const quiet = noise.map((_, i) => {
    const x = i % CW, y = i / CW | 0; if (blind[i] > 0.2) return 0;
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (noise[clamp(y + b, 0, CH - 1) * CW + clamp(x + a, 0, CW - 1)] > cfg.busy) return 0;
    return 1;
  });
  const z = new Int8Array(W * H);
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++)
    z[i] = quiet[CELLS[y] * CW + CELLS[x]] ? Math.round(clamp(c[i] / between(noise, x, y), -10.5, 10.5) * STEPS) : NONE;
  return { z, noise, quiet, r, R, c };
}

/** Reads one photo. Gives { skipped } or its layers: z (contrast over its usual variation), noise, and what was looked for. */
function survey(bytes) {
  const img = J.decode(bytes), Y = img.planes[0], ratio = img.width / img.height;
  if (Math.abs((ratio < 1 ? 1 / ratio : ratio) - ASPECT) > 0.015) return { skipped: 'cropped (not 3:2)' };
  if (ratio < 1) return { skipped: 'turned upright by another program' };          // which way round the sensor was is anyone's guess
  if (img.width < 1000) return { skipped: 'too small' };
  if (Y.sx * Y.sy !== 1) return { skipped: 'stored in an unusual way' };
  const fnum = aperture(img), { L, blind } = shrink(Y);
  const layers = [];
  for (const R of fnum ? [SHADOW / fnum] : [2.6, 5, 9]) { const { c, ...l } = layer(L, blind, R); layers.push(l); }  // without an f-number, try a small, a middling and a wide shadow
  return { fnum, scene: outline(L), layers };
}

/* ---- 2. combine ---- */

const perArea = l => 100 * predict(1, l.R, l.r);           // % of contrast that a speck of area 1 makes in this layer
/** How much a layer says about each cell: the clearness, squared, of a speck of area 1. */
const worth = l => { const g = perArea(l); return l.noise.map((n, i) => l.quiet[i] * (g / n) ** 2); };
/** For each photo column (or row), where it is in the layer, stretched by s and moved by d. */
const track = (n, s, d) => Int32Array.from({ length: n }, (_, i) => { const v = Math.round((i - (n - 1) / 2) * s + (n - 1) / 2) + d; return d ? (v % n + n) % n : v < 0 || v >= n ? -1 : v; });

/** Layers added up. */
class Pile {
  constructor(layers = [], shifts) { this.num = new Float32Array(W * H); this.den = new Float32Array(W * H); layers.forEach((l, i) => this.add(l, shifts?.[i])); }
  add(l, [dx, dy] = [0, 0]) {
    const { num, den } = this, X = track(W, l.stretch, dx), Y = track(H, l.stretch, dy), g = perArea(l), w = l.noise.map(n => g / n), { z } = l, column = X.map(v => v / CELL);   // column: of cells
    for (let y = 0, i = 0; y < H; y++) {
      const o = Y[y] * W, oc = CELLS[Y[y]] * CW;
      if (Y[y] < 0) { i += W; continue; }
      for (let x = 0; x < W; x++, i++) {
        const v = X[x] < 0 ? NONE : z[o + X[x]]; if (v === NONE) continue;
        const k = w[oc + column[x]]; num[i] += k * clamp(v, -8 * STEPS, 8 * STEPS); den[i] += k * k;
      }
    }
  }
  /** The sum at each place, in units of what chance would give. */
  total() { const { num, den } = this; return num.map((v, i) => den[i] ? v / (STEPS * Math.sqrt(den[i])) : 0); }
}
/** Places that stand out (sign 1: dark ones, -1: bright ones), clearest first. */
function peaks(T, least, sign = 1) {
  const q = cfg.apart, found = [];
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    const v = sign * T[i]; if (v < least) continue;
    let top = true;
    for (let b = -q; b <= q && top; b++) for (let a = -q; a <= q; a++) {
      const X = x + a, Y = y + b; if (X < 0 || Y < 0 || X >= W || Y >= H || !a && !b) continue;
      const o = sign * T[Y * W + X]; if (o > v || o === v && (b < 0 || !b && a < 0)) { top = false; break; }
    }
    if (top) found.push({ x, y, t: v });
  }
  return found.sort((a, b) => b.t - a.t);
}
/** The middle of a peak, to a fraction of a px: the top of the bowl that fits the values around it best. */
function centre(T, p) {
  const q = 3, A = Array.from({ length: 6 }, () => new Float64Array(7));
  for (let b = -q; b <= q; b++) for (let a = -q; a <= q; a++) {
    const X = p.x + a, Y = p.y + b; if (X < 0 || Y < 0 || X >= W || Y >= H || a * a + b * b > q * q + 1) continue;
    const f = [1, a, b, a * a, b * b, a * b], v = T[Y * W + X], w = Math.max(0, v) + 0.1;
    for (let m = 0; m < 6; m++) { for (let n = 0; n < 6; n++) A[m][n] += w * f[m] * f[n]; A[m][6] += w * f[m] * v; }
  }
  for (let m = 0; m < 6; m++) for (let n = 0; n < 6; n++) if (n !== m) { const k = A[n][m] / A[m][m]; for (let c = m; c < 7; c++) A[n][c] -= k * A[m][c]; }
  const [, bx, by, cx, cy, cxy] = A.map((r, m) => r[6] / r[m]), det = 4 * cx * cy - cxy * cxy, dx = (cxy * by - 2 * cy * bx) / det, dy = (cxy * bx - 2 * cx * by) / det;
  return cx < 0 && det > 0 && Math.hypot(dx, dy) < 2 ? { ...p, x: p.x + dx, y: p.y + dy } : p;
}
/** Where a place on the pattern is in a layer: its number there, or -1. */
const spot = (l, p, s = l.stretch) => {
  const x = Math.round((p.x - (W - 1) / 2) * s + (W - 1) / 2), y = Math.round((p.y - (H - 1) / 2) * s + (H - 1) / 2);
  return x < 0 || y < 0 || x >= W || y >= H || l.z[y * W + x] === NONE ? -1 : y * W + x;
};
const cellOf = i => CELLS[i / W | 0] * CW + CELLS[i % W];
/** The stretch that lines a layer up best with the pile. The layer's own part in the pile, if it is in it, has no say. */
function lineUp(l, pile, list) {
  const g = perArea(l), marks = [];
  for (const p of list) {
    const o = p.y * W + p.x, mine = l.stretch ? spot(l, p) : -1; let num = pile.num[o] / STEPS, den = pile.den[o];
    if (mine >= 0) { const w = g / l.noise[cellOf(mine)]; num -= w * clamp(l.z[mine] / STEPS, -8, 8); den -= w * w; }
    if (den > 0.01 && num > 2 * Math.sqrt(den)) marks.push({ x: p.x, y: p.y, area: num / den });
  }
  const scores = [], n = Math.round(cfg.stretch / 0.001);
  for (let k = -n; k <= n; k++) {
    let v = -0.03 * k * k;
    for (const p of marks) { const o = spot(l, p, 1 + k * 0.001); if (o >= 0) v += clamp(l.z[o] / STEPS, -3, 6) * Math.min(3, p.area * g / l.noise[cellOf(o)]); }
    scores.push(v);
  }
  const top = Math.max(...scores); let s = 0, sk = 0;
  scores.forEach((v, i) => { const p = Math.exp(v - top); s += p; sk += p * (i - n); });
  return { stretch: 1 + 0.001 * sk / s, score: top };
}

/** How a speck shows around its middle in a layer: 1 there, by distance in px. */
function profile(l) {
  const f = shade(4, l.R), at = (r0, r1) => { const o = []; for (let y = -Math.ceil(r1); y <= r1; y++) for (let x = -Math.ceil(r1); x <= r1; x++) { const d = Math.hypot(x, y); if (d >= r0 && d <= r1) o.push([x, y]); } return o; };
  const disc = at(0, l.r), ring = at(1.7 * l.r + 1.5, 1.7 * l.r + 5), level = (o, d) => o.reduce((s, [x, y]) => s + Math.log(f(Math.hypot(x + d, y))), 0) / o.length;
  const t = []; for (let d = 0; d <= 2.7 * l.r + l.R + 8; d++) t.push(level(ring, d) - level(disc, d));
  return t.map(v => v / t[0]);
}
/** Takes a speck out of a layer. */
function wipe(l, p) {
  const t = l.gone, q = t.length - 2, cx = (p.x - (W - 1) / 2) * l.stretch + (W - 1) / 2, cy = (p.y - (H - 1) / 2) * l.stretch + (H - 1) / 2, g = perArea(l) * p.weight * STEPS;
  for (let y = Math.max(0, Math.ceil(cy - q)); y <= Math.min(H - 1, cy + q); y++) for (let x = Math.max(0, Math.ceil(cx - q)); x <= Math.min(W - 1, cx + q); x++) {
    const d = hypot(x - cx, y - cy), o = y * W + x; if (d >= q || l.z[o] === NONE) continue;
    const k = d | 0; l.z[o] = clamp(Math.round(l.z[o] - g / l.noise[cellOf(o)] * (t[k] + (t[k + 1] - t[k]) * (d - k))), -127, 127);
  }
}

/**
 * Finds the places that are dark in photo after photo. photos: survey() results with their number (id) and wall.
 * Gives { list: [{ x, y, t }], used: [{ id, stretch, R, r }], same: how many were left out as repeats of a view }.
 */
function combine(photos, passes = 3) {
  const power = p => Math.max(...p.layers.map(l => worth(l).reduce((a, b) => a + b, 0)));
  /* Photos of the very same view, on a tripod or in a burst: their scenery stays put as well, so only the best one counts. */
  const norm = p => Math.sqrt(p.scene.reduce((a, v) => a + v * v, 0) / p.scene.length);
  const order = photos.map(p => ({ p, power: power(p), size: Math.max(1, norm(p)) })).filter(o => o.power > 0).sort((a, b) => b.power - a.power), kept = [];
  for (const o of order) if (!kept.some(k => o.p.scene.reduce((a, v, i) => a + v * k.p.scene[i], 0) / o.p.scene.length / (o.size * k.size) > 0.5)) kept.push(o);
  const same = order.length - kept.length;
  /* Without an f-number a photo comes with several layers. It joins last, and only the one that agrees best with the others stays. */
  const [sure, open] = [kept.filter(o => o.p.fnum), kept.filter(o => !o.p.fnum)].map(l => l.map(o => o.p)), queue = [...sure, ...open];
  for (const p of queue) for (const l of p.layers) l.photo = p;
  if (!queue.length) return { list: [], used: [], same };
  const list = pile => peaks(pile.total(), 4).slice(0, 250);
  /** Start from the clearest photo and add the rest one by one, each lined up with those before it. */
  const grow = start => {
    const pile = new Pile(), layers = []; let sum = 0;
    for (const p of queue) {
      const marks = layers.length ? list(pile) : [];
      const tries = p.layers.map(l => layers.length ? lineUp({ ...l, stretch: 0 }, pile, marks) : { stretch: 1, score: l === start ? 1 : 0 }), k = tries.reduce((b, t, i) => t.score > tries[b].score ? i : b, 0);
      layers.push({ ...p.layers[k], ...tries[k] }); pile.add(layers.at(-1)); sum += tries[k].score;
    }
    return { layers, pile, sum };
  };
  let { layers, pile } = queue[0].layers.map(grow).reduce((a, b) => b.sum > a.sum ? b : a);
  for (let pass = 0; pass < passes; pass++) {
    const marks = list(pile); if (marks.length < 3) break;
    for (const l of layers) Object.assign(l, lineUp(l, pile, marks));
    const usual = median(layers.map(l => l.stretch)); for (const l of layers) l.stretch /= usual;
    pile = new Pile(layers);
  }
  /** The places that stand out more than chance explains. */
  let state = 12345; const rnd = n => (state = (state * 16807) % 2147483647) % n, ROUNDS = 2, floor = Math.min(cfg.dusty.least, cfg.usual.least);
  const wrong = [];
  for (let k = 0; k < ROUNDS; k++) if (layers.length > 1) wrong.push(...peaks(new Pile(layers, layers.map((_, i) => i ? [60 + rnd(W - 120), 60 + rnd(H - 120)] : [0, 0])).total(), floor).map(p => p.t));
  wrong.sort((a, b) => b - a);
  let rule = cfg.usual;
  const clear = T => {
    const real = peaks(T, floor), firm = real.filter(d => d.t > 1.5 * floor);
    /* A strong speck has a bright rim in this measure: not counted. */
    const bright = peaks(T, floor, -1).filter(b => !firm.some(d => d.t > 1.5 * b.t && Math.hypot(d.x - b.x, d.y - b.y) < 25)).map(p => p.t);
    let least = Infinity, n = 0, m = 0;
    for (let i = 0; i < real.length; i++) {
      const { t } = real[i]; if (t < rule.least) break;
      while (n < wrong.length && wrong[n] >= t) n++;
      while (m < bright.length && bright[m] >= t) m++;
      if (Math.max(n / ROUNDS, m) <= rule.share * (i + 1)) least = t;
    }
    return real.filter(p => p.t >= least);
  };
  const T = pile.total(), found = [], join = (T, list) => { for (const p of list) { if (found.length >= cfg.specks) return; const c = centre(T, p); if (found.every(o => Math.hypot(o.x - c.x, o.y - c.y) >= cfg.apart)) found.push(c); } };
  if (sure.length >= open.length && peaks(T, 6).length >= cfg.dusty.from) rule = cfg.dusty;   // without f-numbers there is more guesswork, so more chance
  join(T, clear(T));
  /* A speck close to a bigger one is hidden by it. So take the ones found so far out of the photos, and look at what is still dark. */
  const first = found.slice();
  if (first.length) {
    for (const l of layers) l.gone = profile(l);
    for (const p of first) {
      let a = 0, b = 0, full = 0;
      const parts = layers.map(l => { const o = spot(l, p); return o < 0 ? null : { v: l.z[o] / STEPS, w: perArea(l) / l.noise[cellOf(o)] }; }).filter(Boolean), plain = parts.filter(t => t.v < 10);
      for (const { v, w } of plain.length ? plain : parts) { a += v * w; b += w * w; }
      p.weight = b ? Math.max(0, a / b) : 0;
      for (const { v, w } of parts) if (v >= 10) full = Math.max(full, v / w);
      if (full > p.weight) p.weight = full;
      for (const l of layers) wipe(l, p);
    }
    const left = new Pile(layers).total();
    join(left, clear(left).filter(q => first.every(p => { const d = Math.hypot(p.x - q.x, p.y - q.y); return d > 25 || q.t > 4 && q.t > 0.35 * p.t; })).map(q => ({ ...q, beside: true })));
  }
  return { list: found, same, used: layers.map(l => ({ id: l.photo.id, wall: !!l.photo.wall, fnum: l.photo.fnum, stretch: l.stretch, R: l.R, r: l.r, quiet: l.quiet, noise: l.noise })) };
}

/* ---- 3. probe ---- */

/** Measures every place in list in one photo, with each size of disc: contrast and noise, one after the other. Noise 0: nothing to see there. */
function probe(bytes, { list, stretch, quiet }) {
  const img = J.decode(bytes), full = img.width / REF;
  let k = 1; while (k < 8 && full / k >= 2) k *= 2;
  const u = full / k, Y = new View(img.planes[0], k, 0.55 * u), w = img.width / k, h = img.height / k, out = new Float32Array(list.length * PROBES.length * 2);
  const at = (p, size) => clamp(size / 2 + ((p + 0.5) * u - size / 2) * stretch - 0.5, 0, size - 1);
  list.forEach((p, i) => {
    const x = at(p.x, w), y = at(p.y, h);
    if (!quiet[clamp(y / u / CELL | 0, 0, CH - 1) * CW + clamp(x / u / CELL | 0, 0, CW - 1)]) return;
    look(Y, { x, y }, u, PROBES, 1.5).forEach((o, j) => { if (o) { out[(i * PROBES.length + j) * 2] = o.contrast; out[(i * PROBES.length + j) * 2 + 1] = o.noise; } });
  });
  return out;
}

/* ---- 4. solve ---- */

const AREAS = [], SIZES = [];
for (let a = 0.15; a < 45; a *= 1.08) AREAS.push(a);
for (let r = 1.4; r < 26; r *= 1.08) SIZES.push(r);
let table = null;                                          // what each disc reads, for every shadow size and area

/** photos: combine()'s `used`, each with `seen` from probe(). Gives { dust: [[x, y, area]], specks, photos }. */
function solve({ list, photos }) {
  const n = PROBES.length;
  table ??= SIZES.map(R => AREAS.map(a => PROBES.map(r0 => predict(a, R, r0))));
  const readings = photos.map(p => list.map((_, i) => PROBES.map((_, j) => { const o = (i * n + j) * 2; return p.seen[o + 1] ? { contrast: p.seen[o], noise: p.seen[o + 1] } : null; })));
  const gain = (seen, light, tone) => { let s = 0; for (let j = 0; j < n; j++) s += support(seen[j], tone * light[j]); return s; };
  const index = (all, v) => clamp(Math.round(Math.log(v / all[0]) / Math.log(1.08)), 0, all.length - 1);
  const fits = photos.map(p => ({ size: index(SIZES, p.R), tone: 1, score: 0 }));
  /* First sizes: from each photo's word on its own, with the f-number's shadow size. */
  let area = list.map(() => index(AREAS, 1.5));
  const sizeUp = () => { area = list.map((_, i) => {
    let best = -Infinity, at = 0;
    AREAS.forEach((a, k) => { let s = -0.1 * Math.log(a / 1.2) ** 2; photos.forEach((_, f) => { s += gain(readings[f][i], table[fits[f].size][k], fits[f].tone); }); if (s > best) { best = s; at = k; } });
    return at;
  }); };
  sizeUp();
  for (let round = 0; round < 5; round++) {
    const voters = list.map((_, i) => i).sort((a, b) => AREAS[area[b]] * list[b].t - AREAS[area[a]] * list[a].t).slice(0, 150);
    photos.forEach((p, f) => {
      let best = { score: -Infinity };
      SIZES.forEach((R, size) => {
        const prior = p.fnum ? -Math.min(8, Math.log(R * p.fnum / SHADOW) ** 2 / 0.18) : 0; if (Math.abs(Math.log(R / p.R)) > 0.9) return;
        for (let tone = 0.35; tone < 2.6; tone *= 1.12) {
          let score = prior - Math.log(tone) ** 2 / 0.4;
          for (const i of voters) score += gain(readings[f][i], table[size][area[i]], tone);
          if (score > best.score) best = { score, size, tone };
        }
      });
      fits[f] = best;
    });
    /* Sizes and tones can only be told apart up to a common factor: let the tones be 1 on average. */
    const heard = fits.filter(f => f.score > 3), usual = Math.exp(heard.reduce((a, f) => a + Math.log(f.tone), 0) / Math.max(1, heard.length));
    for (const f of fits) f.tone /= usual;
    sizeUp();
  }
  const specks = list.map((p, i) => {
    const parts = photos.map((_, f) => gain(readings[f][i], table[fits[f].size][area[i]], fits[f].tone));
    const total = parts.reduce((a, b) => a + b, 0), top = Math.max(...parts), best = photos[parts.indexOf(top)];
    return { x: p.x, y: p.y, area: AREAS[area[i]], clear: p.t, sure: total, photos: parts.filter(v => v > 1).length, against: parts.filter(v => v < -1).length, alone: total - top, wall: !!best?.wall, beside: !!p.beside };
  });
  /* Dust shows in every photo where it can. Seen in just one, it counts only on a plain wall. */
  const good = specks.filter(s => s.area >= cfg.smallest && s.sure >= cfg.sure && (s.photos >= 2 && s.alone > 1 || s.photos >= 1 && (s.wall || s.alone > 1 && !s.against))).sort((a, b) => b.area - a.area);
  return { specks: good, all: specks, photos: photos.map((p, f) => ({ id: p.id, wall: p.wall, fnum: p.fnum, stretch: p.stretch, shadow: SIZES[fits[f].size], tone: fits[f].tone, score: fits[f].score })) };
}

/* ---- all together ---- */

/**
 * sources: [{ wall, ... }], whatever call() needs to get at the photo. call(step, args, source) runs a step, anywhere;
 * tell(stage, done, all) hears how far it is. Gives { found, dust, specks, photos, skipped, same, failed, cover, seen }:
 * found says whether there is a pattern at all, cover is the share of the frame that was seen well, seen has the details, cell by cell.
 */
async function learn(sources, call, tell = () => {}) {
  let kept = [], done = 0, plain = 0; const skipped = new Map(), failed = [];
  await Promise.all(sources.map(async (source, id) => {
    try {
      const s = await call('survey', [], source);
      if (s.skipped) skipped.set(s.skipped, (skipped.get(s.skipped) || 0) + 1);
      else {
        if (s.layers.some(l => l.quiet.includes(1))) plain++;
        kept.push({ ...s, id, wall: !!source.wall, worth: s.layers.map(worth).reduce((a, b) => a.map((v, i) => Math.max(v, b[i]))) });
        /* Too many to hold: let go of the one that adds least to what the others show, part by part of the frame. */
        if (kept.length > cfg.most) {
          const all = new Float32Array(CW * CH); for (const p of kept) p.worth.forEach((v, i) => { all[i] += v; });
          const adds = kept.map(p => p.wall ? Infinity : p.worth.reduce((a, v, i) => a + (all[i] ? v / all[i] : 0), 0));
          kept.splice(adds.indexOf(Math.min(...adds)), 1);
        }
      }
    } catch (e) { if (e.stopped) throw e; failed.push(e.message); }
    tell('survey', ++done, sources.length);
  }));
  kept.sort((a, b) => a.id - b.id);
  tell('combine', 0, 1);
  const found = await call('combine', [kept.map(({ worth, ...p }) => p)]);
  kept = null;
  const result = { found: false, given: sources.length, plain, firm: 0, dust: [], specks: [], photos: [], seen: null, cover: 0, candidates: found.list.length, same: found.same, skipped: [...skipped], failed: failed.length };
  if (!found.list.length) return result;
  done = 0; tell('probe', 0, found.used.length);
  await Promise.all(found.used.map(async p => {
    p.seen = await call('probe', [{ list: found.list, stretch: p.stretch, quiet: p.quiet }], sources[p.id]);
    tell('probe', ++done, found.used.length);
  }));
  tell('solve', 0, 1);
  /* How well was each part of the frame seen? The area of the smallest speck that would have stood out there. */
  const told = new Float32Array(CW * CH); for (const p of found.used) worth(p).forEach((v, i) => { told[i] += v; });
  const seen = Array.from(told, v => v ? cfg.firm.clear / Math.sqrt(v) : Infinity);
  const { specks, photos, all } = await call('solve', [{ list: found.list, photos: found.used.map(({ quiet, noise, ...p }) => p) }]);
  const round = (v, d) => +v.toFixed(d);
  for (const { x, y } of specks) for (let i = 0; i < seen.length; i++) if (Math.hypot((i % CW + 0.5) * CELL - x, ((i / CW | 0) + 0.5) * CELL - y) < 45) seen[i] = Math.min(seen[i], cfg.plain);   // a big speck unsettles its own surroundings
  const firm = specks.filter(s => s.clear >= cfg.firm.clear && s.sure >= cfg.firm.sure && s.photos >= Math.min(cfg.firm.photos, photos.length)).length;
  return { ...result, specks, photos, all, firm, found: firm >= cfg.firm.least, seen, cover: seen.filter(a => a <= cfg.plain).length / seen.length, dust: specks.map(s => [round(clamp(s.x, 0, W - 1), 1), round(clamp(s.y, 0, H - 1), 1), round(s.area, 2)]) };
}

/* ---- the diagnostic file ---- */

/** What is worth keeping of a result, small enough to store. No photo names, nothing about the photos but their optics. */
function pattern(name, r, made = '') {
  const v = (x, d = 1) => +x.toFixed(d), line = s => [v(s.x), v(s.y), v(s.area, 2), v(s.clear), v(s.sure), s.photos, s.against];
  return { name, dust: r.dust, about: {
    made, cover: v(r.cover, 2), firm: r.firm, given: r.given, repeats: r.same, skipped: r.skipped, unreadable: r.failed,
    photos: r.photos.map(p => [p.fnum && v(p.fnum), v(p.shadow), v(p.stretch, 4), v(p.tone, 2), p.wall ? 1 : 0]),
    specks: r.specks.map(line), doubtful: r.all.filter(s => !r.specks.includes(s)).map(line),
  } };
}
/**
 * A pattern brought up to date with what compare() in changes.js found, under this name. `about` keeps what was known of it
 * and adds a line of history, so that the diagnostic file tells how it came about. p itself stays as it is.
 */
function revise(p, name, { fresh, gone, shows, looked }, made = '') {
  const v = (x, d = 1) => +x.toFixed(d), out = new Set(gone.map(g => g.i)), added = fresh.map(s => [v(clamp(s.x, 0, W - 1)), v(clamp(s.y, 0, H - 1)), v(s.area, 2)]);
  return { name, dust: [...p.dust.filter((_, i) => !out.has(i)), ...added].sort((a, b) => b[2] - a[2]), about: { ...p.about, changes: [...p.about?.changes || [], {
    made, from: p.name, looked, shows, added: fresh.map((s, i) => [...added[i], v(s.sure), s.photos, s.against]), removed: gone.map(s => [...p.dust[s.i], v(s.sure), s.photos]),
  }] } };
}
/** The file for whoever adds the pattern to the app: what to do in words, then the pattern as JSON. */
function report({ name, dust, about: a }) {
  const rows = (l, n) => l.map((s, i) => (i % n ? ' ' : '\n    ') + JSON.stringify(s)).join(',').trimStart(), block = (key, l, n) => `,
  "${key}": [
    ${rows(l, n)}
  ]`;
  const changes = a.changes || [], last = changes.at(-1), made = last?.made || a.made, left = a.photos && a.skipped.map(([why, n]) => `${n} ${why}`).join(', ');
  const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
  return `SENSOR DUST PATTERN: ${name}
Diagnostic file from the Sensor Dust Remover app${made && ', ' + made}

What this is
  The places of ${dust.length} dust specks on a camera's sensor, ${a.photos ? `worked out from ${a.photos.length} photos` : `starting from the pattern "${changes[0].from}"`}${last ? ' and brought up to date since' : ''}.

To do (for an AI agent, or anyone who looks after the app)
  Add this pattern to the app, so that "${name}" can be chosen on its opening page:
  1. In the app's repository, run:  node add-pattern.js "path/to/this file"
     It checks the pattern and writes it into patterns.js. Nothing else needs changing.
     (Without that script: add { name, dust } below to the PATTERNS list in patterns.js by hand.)${last ? `
     If it should take the place of a pattern that is there already, add:  --name "That Pattern" --replace
     Ask first: photos from before the dust changed still need the old one.` : ''}
  2. Run:  node test.js
  3. Commit, and publish the way the repository's CLAUDE.md says.
  Leave the other patterns, and "dust" below, as they are.
${last ? `
What has changed
${changes.map(c => `  ${c.made ? c.made + ': ' : ''}"${c.from}" with ${count(c.added.length, 'speck')} added and ${c.removed.length} removed, going by ${count(c.shows, 'photo')} that showed its dust, of ${c.looked}.`).join('\n')}
` : ''}
How to read it
  dust      [x, y, area], largest first. x and y are px from the top left of a 1620 x 1080 landscape frame,
            whatever the photo's own size. area is what the speck covers on the sensor, in square px.${last ? `
  changes   each time it was brought up to date. added: [x, y, area, sure, photos for, photos against],
            removed: [x, y, area, sure, photos that should have shown it and did not]. sure: log-likelihood.
            All of these are in "dust" already, or out of it.` : ''}${a.photos ? `
  specks    ${last ? 'the specks it was first made of,' : 'the same specks'} with the evidence: [x, y, area, clear, sure, photos for, photos against].
            clear: how far it stands out from chance, 5 or more is beyond doubt (${a.firm} here).
            sure: log-likelihood that it is dust, all photos together.
  doubtful  places that were looked at and left out, in the same form. They are not in "dust".
  photos    [f-number, shadow radius in px, stretch of the pattern by the lens, darkness, 1 if a plain wall].

How complete it is
  ${Math.round(a.cover * 100)}% of the frame was seen plainly enough to show a middling speck. Specks elsewhere may be missing.
  Photos given: ${a.given}. Used: ${a.photos.length}. Repeats of the same view: ${a.repeats}.${left && ` Left out: ${left}.`}${a.unreadable ? ` Unreadable: ${a.unreadable}.` : ''}` : ''}

----- pattern -----
{
  "kind": "sensor-dust-pattern",
  "version": 1,
  "name": ${JSON.stringify(name)},
  "frame": [${W}, ${H}],
  "dust": [
    ${rows(dust, 6)}
  ]${last ? block('changes', changes, 1) : ''}${a.photos ? block('specks', a.specks, 4) + block('doubtful', a.doubtful, 4) + block('photos', a.photos, 5) : ''}
}
`;
}
/** Reads such a file, or only its JSON part. Throws if it is not a pattern that the app could use. */
function readReport(text) {
  let p; try { p = JSON.parse(text.slice(text.indexOf('\n{') + 1, text.lastIndexOf('}') + 1)); } catch { throw new Error('This is not a dust pattern file, or part of it is missing.'); }
  if (typeof p.name !== 'string' || !p.name.trim()) throw new Error('The pattern has no name.');
  if (p.frame && p.frame.join() !== [W, H].join()) throw new Error(`The pattern is for another frame than ${W} x ${H}.`);
  if (!Array.isArray(p.dust) || p.dust.length < cfg.firm.least) throw new Error('The pattern has too few specks.');
  for (const d of p.dust) if (!Array.isArray(d) || d.length !== 3 || !d.every(Number.isFinite) || d[0] < -10 || d[0] > W + 10 || d[1] < -10 || d[1] > H + 10 || d[2] <= 0 || d[2] > 60) throw new Error(`Not a speck: ${JSON.stringify(d)}`);
  return { name: p.name.trim(), dust: p.dust, photos: p.photos?.length };
}

const api = { survey, combine, probe, solve, learn, pattern, revise, report, readReport, cfg, CW, CH, parts: { W, H, CELL, NONE, STEPS, BUSY: cfg.busy, shrink, outline, layer } };   // parts: for changes.js
if (node) module.exports = api; else root.Learn = api;
})(typeof self !== 'undefined' ? self : this);
