importScripts('jpeg.js', 'dust.js', 'zip.js');
onmessage = async ({ data: { id, file, entry } }) => {
  try {
    const src = entry ? await Zip.open(entry) : new Uint8Array(await file.arrayBuffer()), r = Dust.clean(src);
    const out = r.bytes === src ? null : r.bytes;
    postMessage({ id, spots: r.spots, width: r.width, height: r.height, skipped: r.skipped, out }, out ? [out.buffer] : []);   // handed over, not copied
  } catch (e) { postMessage({ id, error: e.message, memory: /memory|allocation/i.test(e.message) }); }
};
