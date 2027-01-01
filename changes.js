/*
 * Has the dust changed? Compares a batch of photos with the pattern they were cleaned with.
 *
 * Cleaning a photo already tells how wide and how dark dust shows in it, and how its lens stretches the
 * pattern. So while it is at it, each photo leaves a small trace of two things:
 *   before the repairs: how each speck of the pattern shows, if it should show at all
 *   after them:         which dark spots are left in plain areas
 * Once the batch is done, compare() puts the traces together:
 *   new:  dark spots at the same place in photo after photo, as dark in each as one and the same speck would be
 *   gone: specks that photo after photo should show, and none does
 * Both are only said when there is hardly any doubt. What chance can do is measured on the batch itself, by
 * comparing the photos wrongly shifted. And photos count as separate witnesses only if they show different
 * scenery there: whatever stands still in a burst or on a tripod would look like dust.
 */
(function (root) {
'use strict';
const node = typeof module !== 'undefined' && module.exports;
const Dust = node ? require('./dust.js') : root.Dust, Learn = node ? require('./learn.js') : root.Learn;
const { SHADOW, predict, probeSize, support, median, hypot, clamp } = Dust.parts, { CW, CH } = Learn, { W, H, CELL, NONE, STEPS, BUSY, shrink, outline, layer } = Learn.parts;

const cfg = {
  visible: 0.006,      // contrast: fainter spots are hardly ever repaired, so a speck has to show more than this
  faintest: 0.45,      // a speck is gone only if not even this share of its darkness is there
  spots: 2500,         // kept per photo, the clearest ones
  least: 1.5,          // how clear a spot must be to be kept, in units of the variation around it
  reach: 3.5,          // px that a spot may be away from where the others have it
  apart: 7,            // px that a new speck keeps from the others
  margin: 10,          // px along the edges where nothing is sure
  photos: 3,           // as many must show a new speck
  doubts: 4,           // and as many must miss one that is gone
  fresh: 6,            // evidence (log-likelihood) for a new speck
  gone: 7,             // evidence that a speck is not there
  seen: 1,             // evidence, photo by photo, that it is
  rounds: 5,           // how often chance is tried
  most: 300,           // places looked into
  alike: 0.5,          // from here on, two photos show the same scenery
  plenty: 24,          // as many different views leave no doubt that it is not the scenery
};
const AREAS = []; for (let a = 0.24; a < 90; a *= 1.15) AREAS.push(a);

/* ---- one photo ---- */

/**
 * Which specks can be told from their neighbours? A place is compared with the middle brightness of a ring around it, so a few
 * shadows across the ring do no harm, but many make the ring dark too. (One that covers the place itself only makes it look dusty.)
 */
function apart(dust, size, light) {
  const far = 1.7 * probeSize(size) + 3.75, ring = Array.from({ length: 16 }, (_, k) => [far * Math.cos(k * Math.PI / 8), far * Math.sin(k * Math.PI / 8)]);
  return dust.map(([x, y], i) => {
    const near = dust.filter(([a, b, area], j) => j !== i && light[j] > 0.25 * light[i] && hypot(a - x, b - y) < far + size + Math.sqrt(area / Math.PI));
    return ring.filter(([a, b]) => near.some(d => hypot(x + a - d[0], y + b - d[1]) < size + Math.sqrt(d[2] / Math.PI))).length <= 4;
  });
}
/**
 * What a reading says about a speck that should be this dark: positive if it shows, negative if not even a faint one is there
 * although this photo would have shown it. The plainer a photo is, the more it says. Null if it says nothing.
 */
function verdict(o, light) {
  if (!o || o.bg < 30 || o.bg > 225) return null;
  const there = Math.max(...[cfg.faintest, 0.7, 1, 1.4].map(k => support(o, k * light)));
  if (there > 0.5 || o.contrast > cfg.faintest * light) return Math.max(0, there);
  return -Math.min(3, Math.max(0, support({ contrast: 0.7 * light, noise: o.noise }, 0.7 * light)));
}

/**
 * A big speck in a plain sky is the only thing there that varies, so it would pass for busy scenery and hide itself, the more the
 * clearer it is. So for each lone dark spot, no darker than dust can be, the cells it reaches are given the variation of those around them.
 */
function withoutSpecks(c, rough, blind, R, r) {
  const far = (R + 1.7 * r + 9) / CELL, out = far + 2.5, q = Math.ceil(out), darkest = 150 * predict(AREAS[AREAS.length - 1], R, r), spots = [];
  for (let y = 3; y < H - 3; y++) for (let x = 3, i = y * W + 3; x < W - 3; x++, i++) {
    const v = c[i]; if (v < 0.4 || v > darkest || c[i - 1] > v || c[i + 1] >= v || c[i - W] > v || c[i + W] >= v) continue;
    let top = true; for (let b = -3; b <= 3 && top; b++) for (let a = -3; a <= 3; a++) if (c[i + b * W + a] > v) { top = false; break; }
    if (top) spots.push([x / CELL - 0.5, y / CELL - 0.5, v]);
  }
  for (const [x, y, v] of spots.sort((a, b) => b[2] - a[2])) {
    const inside = [], round = []; let all = 0;
    for (let Y = Math.max(0, Math.ceil(y - q)); Y <= Math.min(CH - 1, y + q); Y++) for (let X = Math.max(0, Math.ceil(x - q)); X <= Math.min(CW - 1, x + q); X++) {
      const d = hypot(X - x, Y - y), o = Y * CW + X;
      if (d <= far) inside.push([X, Y, o]); else if (d <= out) { all++; if (blind[o] <= 0.2) round.push([X, Y, rough[o]]); }
    }
    if (round.length < 20 || round.length < 0.75 * all) continue;
    const noise = v => Math.max(0.06, v * v / 0.676), half = noise(median(round.map(o => o[2])));
    if (half > BUSY || v < 4 * half) continue;                 // most of what is around must be plain
    /* A cell takes after what is nearest to it, so that the side where a cloud begins stays the busier one. */
    const fill = (X, Y) => { let s = 0, k = 0; for (const [a, b, v] of round) { const w = 1 / ((a - X) ** 2 + (b - Y) ** 2 + 0.01) ** 1.5; s += w * v; k += w; } return s / k; };
    if (v > 3 * noise(fill(x, y))) for (const [X, Y, o] of inside) rough[o] = Math.min(rough[o], fill(X, Y));
  }
}

/** Something for Dust.clean() to call. Afterwards `trace` is what the photo says, or null. Whatever goes wrong here, the photo is cleaned all the same. */
function watch(dust) {
  const w = look(dust), safely = step => (...args) => { try { w[step](...args); } catch { w.trace = null; } };
  return { before: safely('before'), after: safely('after'), get trace() { return w.trace; } };
}
function look(dust) {
  const inner = ([x, y]) => x > cfg.margin && y > cfg.margin && x < W - cfg.margin && y < H - cfg.margin;
  return { trace: null,
    before(img, { shadow, fnum, read, skipped }) {
      if (skipped || !read) return;
      const size = shadow ? shadow.size : SHADOW / fnum, tone = shadow ? shadow.tone : 0.6, light = dust.map(d => tone * predict(d[2], size));
      const clear = apart(dust, size, light), ask = dust.map((d, i) => clear[i] && inner(d) && light[i] > cfg.visible);
      const said = read(i => !ask[i]).map((o, i) => verdict(o, light[i]));
      if (shadow) { this.trace = { shows: true, said: Int8Array.from(said, v => v === null ? NONE : Math.round(clamp(v * 10, -127, 127))) }; return; }
      /* The pattern as a whole does not show. Should it have? */
      const told = said.filter(v => v !== null);
      if (told.reduce((a, v) => a + v, 0) < -25 && told.filter(v => v > cfg.seen).length < 0.15 * told.length) this.trace = { shows: false };
    },
    after(img, found, shadow) {
      if (!this.trace?.shows || img.width < img.height) return;    // stored upright: too rare to be worth it
      const { size, tone } = shadow, { stretch } = found.shadow, { L, blind } = shrink(img.planes[0]), { z, noise, quiet, r, c } = layer(L, blind, size, withoutSpecks);
      if (!quiet.includes(1)) return;
      const back = (v, n) => (v - (n - 1) / 2) / stretch + (n - 1) / 2, top = (a, b, c) => { const d = 2 * b - a - c; return d > 0 ? clamp((c - a) / (2 * d), -0.5, 0.5) : 0; };
      const spots = [], least = cfg.least * STEPS, m = cfg.margin;
      for (let y = m; y < H - m; y++) for (let x = m, i = y * W + m; x < W - m; x++, i++) {
        if (z[i] < least) continue;
        const v = c[i]; let peak = true;
        for (let b = -3; b <= 3 && peak; b++) for (let a = -3; a <= 3; a++) { const o = c[i + b * W + a]; if (o > v || o === v && (b < 0 || !b && a < 0)) { peak = false; break; } }
        if (peak) spots.push([back(x + top(c[i - 2], v, c[i + 2]) * 2, W), back(y + top(c[i - 2 * W], v, c[i + 2 * W]) * 2, H), 1 - Math.exp(-v / 100), z[i]]);
      }
      if (spots.length > cfg.spots) spots.sort((a, b) => b[3] - a[3]).length = cfg.spots;
      Object.assign(this.trace, { size, tone, stretch, r,
        spots: Float32Array.from(spots.flatMap(s => s.slice(0, 3))),                     // x, y on the pattern's frame, and contrast
        noise: Uint8Array.from(noise, (v, i) => quiet[i] ? clamp(Math.round(v * 200), 1, 255) : 0),   // in 1/200 %. 0: nothing to see there
        scene: Int8Array.from(outline(L), v => clamp(Math.round(v * 8), -127, 127)) });  // in 1/8 %
    },
  };
}

/* ---- all of them ---- */

/** How sure is it that a speck shows in some of the photos, whatever their share is? said: evidence photo by photo. */
function recurs(said) {
  let best = 0;
  const odds = said.map(v => Math.exp(v) - 1);
  for (let share = 1; share > 0.02; share *= 0.7) { let s = 0; for (const o of odds) s += Math.log(1 + share * o + 1e-9); if (s > best) best = s; }
  return best;
}
/**
 * How alike two photos are in the cells [x0, x1) x [y0, y1), from -1 to 1, the second one moved sideways by dx cells.
 * Plain areas, where there is nothing to compare, count as different.
 */
function likeness(a, b, x0, y0, x1, y1, dx = 0, leave = () => false) {
  let ab = 0, aa = 0, bb = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = Math.max(x0, -dx), end = Math.min(x1, CW - dx), o = y * CW + x; x < end; x++, o++) { if (leave(x, y)) continue; const v = a[o], w = b[o + dx]; ab += v * w; aa += v * v; bb += w * w; n++; }
  const least = 0.7 * 8;                                     // 0.7 % of contrast
  return ab / n / (Math.max(least, Math.sqrt(aa / n)) * Math.max(least, Math.sqrt(bb / n)));
}
/**
 * Is it the same view, as from a tripod or in a burst? Then whatever stands still in it is in the same place too, wherever
 * that is. Clouds and water may have moved, so a few parts that are much alike are enough. But any two horizons at about the
 * same height are alike, and remain so when moved sideways: those have to match all but exactly. Worked out once per pair.
 */
const views = new WeakMap();
function sameView(a, b) {
  if (!views.has(a)) views.set(a, new Map());
  const told = views.get(a); if (told.has(b)) return told.get(b);
  const w = CW / 6, h = CH / 4; let parts = 0;
  const match = (least, ...area) => { const l = likeness(a, b, ...area); return l > 0.95 || l > least && Math.max(likeness(a, b, ...area, 4), likeness(a, b, ...area, -4)) < l - 0.25; };
  for (let y = 0; y < CH; y += h) for (let x = 0; x < CW; x += w) if (match(0.75, x, y, x + w, y + h)) parts++;
  const same = parts >= 3 || match(cfg.alike, 0, 0, CW, CH);
  told.set(b, same); return same;
}
/** Do two photos show the same scenery around a place? The speck itself has no say. */
function alike(a, b, x, y) {
  const cx = clamp(x / CELL | 0, 0, CW - 1), cy = clamp(y / CELL | 0, 0, CH - 1);
  return sameView(a, b) || likeness(a, b, Math.max(0, cx - 8), Math.max(0, cy - 8), Math.min(CW, cx + 9), Math.min(CH, cy + 9), 0, (i, j) => Math.abs(i - cx) < 3 && Math.abs(j - cy) < 3) > cfg.alike;
}
/**
 * Of the photos on one side (1: for a speck, -1: against it) that show the same scenery, only the one that says most about it.
 * list: [{ t: photo, v: evidence }]. Once plenty of different views agree, the rest need not be asked.
 */
function witnesses(list, x, y, side) {
  const kept = [];
  for (const o of list.filter(o => side * o.v > 0.5).sort((a, b) => side * (b.v - a.v))) if (kept.length >= cfg.plenty || !o.t.scene || !kept.some(k => k.t.scene && alike(k.t.scene, o.t.scene, x, y))) kept.push(o);
  return [...kept, ...list.filter(o => side * o.v <= 0.5)];
}

/** The dark spots of all the photos, each photo moved by its shift, to look up by place. */
class Field {
  constructor(photos, shifts) {
    this.photos = photos; this.shifts = shifts;
    const first = this.first = new Int32Array((this.w = Math.ceil(W / 4)) * Math.ceil(H / 4)).fill(-1), next = this.next = [], all = this.all = [];
    photos.forEach(({ left }, p) => { const [dx, dy] = shifts[p]; for (const s of left) { const x = (s.x + dx) % W, y = (s.y + dy) % H, o = (y >> 2) * this.w + (x >> 2); next.push(first[o]); first[o] = all.length; all.push({ x, y, c: s.c, z: s.z, p }); } });
  }
  /** For each photo its clearest spot within reach of a place. */
  around(x, y) {
    const got = new Map(), q = cfg.reach;
    for (let b = Math.max(0, y - q >> 2); b <= Math.min(H - 1, y + q) >> 2; b++) for (let a = Math.max(0, x - q >> 2); a <= Math.min(W - 1, x + q) >> 2; a++)
      for (let i = this.first[b * this.w + a]; i >= 0; i = this.next[i]) { const s = this.all[i]; if (hypot(s.x - x, s.y - y) <= q && !(got.get(s.p)?.z >= s.z)) got.set(s.p, s); }
    return got;
  }
  /** The places that are dark in several photos, most first. */
  places() {
    const rated = [], taken = [];
    for (const s of this.all) if (s.z >= 3) { const near = this.around(s.x, s.y); if (near.size >= cfg.photos) { let sum = 0; for (const o of near.values()) sum += Math.min(6, o.z); rated.push({ x: s.x, y: s.y, sum }); } }
    for (const s of rated.sort((a, b) => b.sum - a.sum)) { if (taken.length >= cfg.most) break; if (taken.every(t => hypot(t.x - s.x, t.y - s.y) > cfg.apart)) taken.push(s); }
    return taken;
  }
  /** What the photos say together about a speck at a place: where exactly, of what area, how sure. */
  judge({ x, y }) {
    for (let k = 0; k < 2; k++) { let n = 0, sx = 0, sy = 0; for (const s of this.around(x, y).values()) { const w = Math.min(8, s.z) ** 2; n += w; sx += w * s.x; sy += w * s.y; } if (n) { x = sx / n; y = sy / n; } }
    const near = this.around(x, y), asked = [];
    this.photos.forEach((t, p) => {
      const [dx, dy] = this.shifts[p], X = (x - dx + W) % W, Y = (y - dy + H) % H, noise = t.at(X, Y); if (!noise) return;
      const s = near.get(p); asked.push({ t, c: s ? s.c : 0, o: { contrast: s ? s.c : 0.8 * noise, noise } });
    });
    let best = { sure: -Infinity, k: 0 };
    const attempt = k => {
      const area = AREAS[k]; if (!area) return;
      const said = asked.map(a => support(a.o, a.t.light[k])), sure = recurs(said) - 0.1 * Math.log(area / 1.2) ** 2;
      if (sure > best.sure) best = { sure, area, said, k };
    };
    for (let k = 1; k < AREAS.length; k += 3) attempt(k);    // roughly, then the sizes next to the best
    const { k } = best; attempt(k - 1); attempt(k + 1);
    return { x, y, ...best, asked };
  }
}

/**
 * dust: the pattern; traces: what watch() left of each photo. Gives { looked, shows, misfits, fresh, gone }:
 * in how many photos the pattern shows, in how many it should have and does not,
 * the new specks [{ x, y, area, sure, photos, against }] and the ones gone [{ i, x, y, area, sure, photos }], i being the place in dust.
 */
function compare(dust, traces) {
  const shows = traces.filter(t => t?.shows), result = { looked: traces.length, shows: shows.length, misfits: traces.filter(t => t && !t.shows).length, fresh: [], gone: [] };

  /* Gone: refuted by several photos, with nothing in any of them to suggest otherwise. */
  dust.forEach(([x, y, area], i) => {
    const list = []; let sum = 0;
    for (const t of shows) if (t.said[i] !== NONE) { const v = t.said[i] / 10; list.push({ t, v }); sum += v; }
    if (sum > -cfg.gone) return;
    const said = witnesses(list, x, y, -1).map(o => o.v), sure = -said.reduce((a, v) => a + v, 0);
    if (sure >= cfg.gone && said.filter(v => v < -0.7).length >= cfg.doubts && recurs(list.map(o => o.v)) < cfg.seen) result.gone.push({ i, x, y, area, sure, photos: said.filter(v => v < -0.7).length });
  });

  /* New: what is left after the repairs, clear of the specks that are known. */
  const photos = shows.filter(t => t.spots).map(t => {
    const close = new Map(), box = 32, key = (a, b) => b * 64 + a;
    for (const [x, y, area] of dust) {
      const far = t.tone * predict(area, t.size) > 0.004 ? Math.max(cfg.apart, t.size + Math.sqrt(area / Math.PI) + 2) : cfg.apart;
      for (let b = Math.floor((y - far) / box); b <= (y + far) / box; b++) for (let a = Math.floor((x - far) / box); a <= (x + far) / box; a++) { const k = key(a, b); if (!close.has(k)) close.set(k, []); close.get(k).push([x, y, far]); }
    }
    const light = AREAS.map(a => Math.min(0.9, t.tone * predict(a, t.size, t.r)));
    /** The variation around a place, as contrast, or 0 if the photo says nothing about it. */
    const at = (x, y) => {
      if (close.get(key(x / box | 0, y / box | 0))?.some(d => hypot(d[0] - x, d[1] - y) < d[2])) return 0;
      const X = (x - (W - 1) / 2) * t.stretch + (W - 1) / 2, Y = (y - (H - 1) / 2) * t.stretch + (H - 1) / 2;
      return X < cfg.margin || Y < cfg.margin || X >= W - cfg.margin || Y >= H - cfg.margin ? 0 : t.noise[(Y / CELL | 0) * CW + (X / CELL | 0)] / 20000;
    };
    const left = []; for (let i = 0; i < t.spots.length; i += 3) { const [x, y, c] = t.spots.subarray(i, i + 3), noise = at(x, y); if (noise) left.push({ x, y, c, z: c / noise }); }
    return { scene: t.scene, light, at, left };
  });
  if (photos.length < cfg.photos) return result;
  let state = 12345; const rnd = n => (state = (state * 16807) % 2147483647) % n;
  let chance = 0;
  for (let k = 0; k < cfg.rounds; k++) {
    const f = new Field(photos, photos.map((_, i) => i ? [60 + rnd(W - 120), 60 + rnd(H - 120)] : [0, 0]));
    for (const p of f.places().slice(0, 40)) chance = Math.max(chance, f.judge(p).sure);
  }
  const field = new Field(photos, photos.map(() => [0, 0])), limit = Math.max(cfg.fresh, 1.3 * chance);
  result.chance = chance;
  const found = [];
  for (const p of field.places()) {
    const s = field.judge(p); if (s.sure < cfg.seen) continue;
    /* A burst has one voice, for a speck or against it. (About one that is gone, all that speaks for it is heard, which is the careful way.) */
    const both = witnesses(s.asked.map((a, i) => ({ ...a, v: s.said[i] })), s.x, s.y, 1);
    const list = witnesses(both, s.x, s.y, -1), sure = recurs(list.map(o => o.v)), count = list.filter(o => o.v > cfg.seen && o.c > cfg.visible).length;
    if (sure >= limit && count >= cfg.photos) found.push({ x: s.x, y: s.y, area: s.area, sure, photos: count, against: list.filter(o => o.v < -cfg.seen).length });
  }
  for (const s of found.sort((a, b) => b.sure - a.sure)) if (result.fresh.every(o => hypot(o.x - s.x, o.y - s.y) >= cfg.apart)) result.fresh.push(s);
  return result;
}

const api = { watch, compare, cfg, parts: { verdict, recurs, Field, sameView } };
if (node) module.exports = api; else root.Changes = api;
})(typeof self !== 'undefined' ? self : this);
