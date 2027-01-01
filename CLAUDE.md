# Sensor dust remover

- One set of files serves every version. The iPhone app is this repo's page on GitHub Pages; the Claude artifact titled "Sensor dust remover" is a copy.
- After any change: run `node test.js`, commit and push, then update the artifact with the changed files among `index.html`, `dust.js`, `patterns.js`, `learn.js`, `changes.js`, `jpeg.js`, `worker.js`, `zip.js`, `icon-180.png`.
- If a file is added to the page, also add it to `FILES` in `sw.js`, or the iPhone app will not work offline.
- To add a dust pattern from a diagnostic file the app made: `node add-pattern.js <file>`, then as after any change. The first pattern in `patterns.js` stays "New Zealand".
- Never commit the owner's photos.
- Pixels outside a repair must stay bit-identical, and a speck that cannot be seen must be left alone.
