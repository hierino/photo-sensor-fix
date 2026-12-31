#!/usr/bin/env node
/*
 * Clean a whole folder:   node clean.js <folder or photos...> [-o output-folder] [-j photos-at-once] [-p pattern]
 * -p is the name of a dust pattern in patterns.js; the first one there is the usual one.
 * Originals are never modified. Results go to <folder>/cleaned unless -o says otherwise.
 */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { Worker, isMainThread, parentPort } = require('worker_threads');
const Dust = require('./dust.js'), PATTERNS = require('./patterns.js');

/* One photo: read, clean, write. */
function clean([src, dst, pattern]) {
  const input = fs.readFileSync(src), r = Dust.clean(input, PATTERNS[pattern].dust), st = fs.statSync(src);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, r.bytes);
  fs.utimesSync(dst, st.atime, st.mtime);
  return { spots: r.spots.length, skipped: r.skipped };
}
const attempt = job => { try { return clean(job); } catch (e) { return { error: e.message }; } };

/* Several at once, each in its own thread. A photo that runs out of memory is
   tried again at the end, when it has the machine to itself. */
async function all(jobs, threads, report) {
  const results = [], again = []; let next = 0, shown = 0;
  const done = (i, r) => { results[i] = r; while (results[shown]) { report(jobs[shown], results[shown]); delete results[shown++]; } };   // in order
  const work = () => new Promise(end => {
    if (next >= jobs.length) return end();
    const w = new Worker(__filename); let i;
    const give = () => { if (next < jobs.length) { i = next++; w.postMessage(jobs[i]); } else { i = -1; w.terminate(); } };
    w.on('message', r => { if (/memory|allocation/i.test(r.error)) again.push(i); else done(i, r); give(); });
    w.on('error', () => {});
    w.on('exit', () => { if (i >= 0) again.push(i); end(); });
    give();
  });
  if (threads > 1) await Promise.all(Array.from({ length: threads }, work));
  for (; next < jobs.length; next++) again.push(next);       // one thread asked for, or every thread died
  for (const i of again.sort((a, b) => a - b)) done(i, attempt(jobs[i]));
}

async function main() {
  const args = process.argv.slice(2), oi = args.indexOf('-o');
  let out = oi >= 0 ? args.splice(oi, 2)[1] : null;
  const ji = args.indexOf('-j'), asked = ji >= 0 ? +args.splice(ji, 2)[1] : 0;
  const pi = args.indexOf('-p'), called = pi >= 0 ? args.splice(pi, 2)[1] : PATTERNS[0].name, pattern = PATTERNS.findIndex(p => p.name.toLowerCase() === called?.toLowerCase());
  if (pattern < 0) { console.error(`No such pattern. There ${PATTERNS.length > 1 ? 'are' : 'is'}: ${PATTERNS.map(p => p.name).join(', ')}`); process.exit(1); }
  if (!args.length || (oi >= 0 && !out) || (ji >= 0 && !(asked >= 1))) {
    console.log('Usage: node clean.js <folder or photos...> [-o output-folder] [-j photos-at-once] [-p pattern]');
    process.exit(1);
  }
  const isDir = p => !!fs.statSync(p, { throwIfNoEntry: false })?.isDirectory();   // a broken link is no folder
  for (const a of args) if (!fs.existsSync(a)) { console.error(`Not found: ${a}`); process.exit(1); }
  out = path.resolve(out || path.join(isDir(args[0]) ? args[0] : path.dirname(args[0]), 'cleaned'));

  const jobs = [], ignored = [];
  (function walk(list, base) {
    for (const p of list) {
      if (path.resolve(p) === out || (base && path.basename(p).startsWith('.'))) continue;   // hidden, unless asked for by name ("." too)
      if (isDir(p)) walk(fs.readdirSync(p).sort().map(f => path.join(p, f)), base || p);
      else if (/\.jpe?g$/i.test(p)) jobs.push([p, path.join(out, base ? path.relative(base, p) : path.basename(p)), pattern]);
      else ignored.push(p);
    }
  })(args, null);

  let fixed = 0, failed = 0;
  const report = ([src], r) => {
    if (r.error) { failed++; return console.error(`${src}: NOT cleaned, ${r.error}`); }
    if (r.spots) fixed++;
    console.log(`${src}: ${r.skipped ? 'copied unchanged, ' + r.skipped : r.spots ? r.spots + ' spots removed' : 'no visible dust, copied unchanged'}`);
  };
  /* A photo never overwrites another, nor itself. */
  const taken = new Set(), todo = jobs.filter(job => {
    const [src, dst] = job, clash = path.resolve(src) === dst || taken.has(dst);
    taken.add(dst);
    if (clash) report(job, { error: 'would overwrite another photo; use a different -o folder' });
    return !clash;
  });
  /* One core is left for everything else, and each photo needs about ROOM of memory. */
  const ROOM = 700e6, cores = os.availableParallelism?.() ?? os.cpus().length;
  const threads = Math.min(todo.length, Math.floor(asked) || Math.max(1, Math.min(16, cores - 1, Math.floor(os.totalmem() / 2 / ROOM))));
  await all(todo, threads, report);
  console.log(`\n${jobs.length} photos, ${fixed} cleaned, ${jobs.length - fixed - failed} unchanged, ${failed} failed -> ${out}`);
  if (ignored.length) console.log(`${ignored.length} other files ignored (only JPEGs are handled).`);
  process.exitCode = failed ? 1 : 0;
}
if (isMainThread) main(); else parentPort.on('message', job => parentPort.postMessage(attempt(job)));
