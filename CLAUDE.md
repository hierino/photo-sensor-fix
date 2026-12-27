# Sensor dust remover

- One set of files serves every version. The iPhone app is this repo's page on GitHub Pages; the Claude artifact titled "Sensor dust remover" is a copy.
- After any change: run `node test.js`, commit and push, then update the artifact with the changed files among `index.html`, `dust.js`, `jpeg.js`, `worker.js`, `zip.js`, `icon-180.png`.
- If a file is added to the page, also add it to `FILES` in `sw.js`, or the iPhone app will not work offline.
- Never commit the owner's photos.
- Pixels outside a repair must stay bit-identical, and a speck that cannot be seen must be left alone.
