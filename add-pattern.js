#!/usr/bin/env node
/*
 * Add a dust pattern to the app:   node add-pattern.js <diagnostic file> [--name "Another Name"] [--replace]
 * The file is what the app saves after working out a new pattern. This writes it into patterns.js.
 */
'use strict';
const fs = require('fs'), path = require('path'), { readReport } = require('./learn.js');

/** The text of patterns.js with the pattern p in it, last in the list or in place of the one with its name. */
function insert(text, p, replace) {
  const dust = p.dust.slice().sort((a, b) => b[2] - a[2]), rows = [];
  for (let i = 0; i < dust.length; i += 6) rows.push('  ' + dust.slice(i, i + 6).map(d => `[${d.join(', ')}]`).join(', ') + ',');
  const entry = `  { name: ${JSON.stringify(p.name)}, dust: [\n${rows.join('\n')}\n] },\n`, end = text.indexOf('\n];\n') + 1;
  if (!end) throw new Error('patterns.js does not look as expected: no end of the PATTERNS list.');
  /* Entries start with "  { name: " and end with "] }," on a line of its own. */
  for (const m of text.matchAll(/^  \{ name: ("(?:[^"\\]|\\.)*"|'[^']*'), dust: \[\n[^]*?\n\] \},\n/gm)) {
    const name = m[1][0] === '"' ? JSON.parse(m[1]) : m[1].slice(1, -1);
    if (name.toLowerCase() !== p.name.toLowerCase()) continue;
    if (!replace) throw new Error(`There is a pattern called "${name}" already. Give this one another name with --name, or put it in its place with --replace.`);
    return text.slice(0, m.index) + entry + text.slice(m.index + m[0].length);
  }
  return text.slice(0, end) + entry + text.slice(end);
}

if (require.main === module) {
  const args = process.argv.slice(2), ni = args.indexOf('--name'), name = ni >= 0 ? args.splice(ni, 2)[1] : null, ri = args.indexOf('--replace');
  if (ri >= 0) args.splice(ri, 1);
  if (args.length !== 1 || ni >= 0 && !name?.trim()) { console.log('Usage: node add-pattern.js <diagnostic file> [--name "Another Name"] [--replace]'); process.exit(1); }
  try {
    const p = readReport(fs.readFileSync(args[0], 'utf8').replaceAll('\r', '')), at = path.join(__dirname, 'patterns.js');
    if (name) p.name = name.trim();
    fs.writeFileSync(at, insert(fs.readFileSync(at, 'utf8').replaceAll('\r', ''), p, ri >= 0));
    console.log(`Added "${p.name}" to patterns.js: ${p.dust.length} specks. Now run: node test.js`);
  } catch (e) { console.error(e.message); process.exit(1); }
} else module.exports = { insert };
