importScripts('jpeg.js', 'patterns.js', 'dust.js', 'learn.js', 'changes.js', 'zip.js');
/* What can be handed over instead of copied. */
const buffers = (v, out = new Set()) => { if (ArrayBuffer.isView(v)) out.add(v.buffer); else if (v && typeof v === 'object') for (const k in v) buffers(v[k], out); return out; };
onmessage = async ({ data: { id, file, entry, dust, step, args } }) => {
  try {
    const src = entry ? await Zip.open(entry) : file && new Uint8Array(await file.arrayBuffer());
    if (step) { const result = (Learn[step] || Changes[step])(...src ? [src] : [], ...args); return postMessage({ id, result }, [...buffers(result)]); }   // part of working out a new pattern, or of finding out whether the dust has changed
    const look = Changes.watch(dust), r = Dust.clean(src, dust, look), out = r.bytes === src ? null : r.bytes;
    postMessage({ id, spots: r.spots, width: r.width, height: r.height, skipped: r.skipped, trace: look.trace, out }, [...buffers(look.trace), ...out ? [out.buffer] : []]);
  } catch (e) { postMessage({ id, error: e.message, memory: /memory|allocation/i.test(e.message) }); }
};
