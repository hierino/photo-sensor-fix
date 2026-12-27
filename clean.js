#!/usr/bin/env node
/*
 * Clean a whole folder:   node clean.js <folder or photos...> [-o output-folder]
 * Originals are never modified. Results go to <folder>/cleaned unless -o says otherwise.
 */
'use strict';
const fs = require('fs'), path = require('path');
const Dust = require('./dust.js');

const args = process.argv.slice(2), oi = args.indexOf('-o');
let out = oi >= 0 ? args.splice(oi, 2)[1] : null;
if (!args.length || (oi >= 0 && !out)) {
  console.log('Usage: node clean.js <folder or photos...> [-o output-folder]');
  process.exit(1);
}
const isDir = p => fs.statSync(p).isDirectory();
for (const a of args) if (!fs.existsSync(a)) { console.error(`Not found: ${a}`); process.exit(1); }
out = path.resolve(out || path.join(isDir(args[0]) ? args[0] : path.dirname(args[0]), 'cleaned'));

const jobs = [], ignored = [];
(function walk(list, base) {
  for (const p of list) {
    if (path.resolve(p) === out || path.basename(p).startsWith('.')) continue;
    if (isDir(p)) walk(fs.readdirSync(p).sort().map(f => path.join(p, f)), base || p);
    else if (/\.jpe?g$/i.test(p)) jobs.push([p, path.join(out, base ? path.relative(base, p) : path.basename(p))]);
    else ignored.push(p);
  }
})(args, null);

let fixed = 0, failed = 0;
const written = new Set();
for (const [src, dst] of jobs) {
  try {
    if (path.resolve(src) === dst || written.has(dst)) throw new Error('would overwrite another photo; use a different -o folder');
    const input = fs.readFileSync(src), r = Dust.clean(input), st = fs.statSync(src);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, r.bytes);
    fs.utimesSync(dst, st.atime, st.mtime);
    written.add(dst);
    if (r.spots.length) fixed++;
    console.log(`${src}: ${r.skipped ? 'copied unchanged, ' + r.skipped : r.spots.length ? r.spots.length + ' spots removed' : 'no visible dust, copied unchanged'}`);
  } catch (e) { failed++; console.error(`${src}: NOT cleaned, ${e.message}`); }
}
console.log(`\n${jobs.length} photos, ${fixed} cleaned, ${jobs.length - fixed - failed} unchanged, ${failed} failed -> ${out}`);
if (ignored.length) console.log(`${ignored.length} other files ignored (only JPEGs are handled).`);
process.exitCode = failed ? 1 : 0;
