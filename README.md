# Sensor dust remover

Removes the dust spots that sit in the same place on every photo from one camera, but only where they are visible.

## Use it

**In a browser:** open `index.html` (double-click works, nothing to install), drop in photos or a folder, check the before/after, then **Save all**. Photos are processed on your own device.

**On an iPhone:** open the hosted page (below) in Safari, tap Share, then **Add to Home Screen**. It then opens like an app and works offline. Tap **Choose photos**, then **Save all**, then **Save Images** in the share sheet to put the cleaned copies in Photos. Large batches are saved 20 at a time.

**Whole folder from a terminal** (needs [Node.js](https://nodejs.org)):

```
node clean.js path/to/photos
```

Cleaned copies go to `path/to/photos/cleaned`, or wherever `-o other-folder` says. Originals are never modified.

## Hosting the page

The page is plain files with no server side, so any static host works. With GitHub Pages: **Settings > Pages > Deploy from a branch**, pick the branch and `/ (root)`. Pages needs a public repository or a paid GitHub plan. Whoever has the address can open the tool, but photos stay on the device that opens it.

## What it does to a photo

1. Looks only at the positions in the dust map (`DUST` at the top of `dust.js`), scaled to the photo and turned for portrait shots.
2. Repairs a position only if there is a compact dark spot there that stands out from its surroundings and is about as strong as the photo's other dust suggests. Spots hidden by grass, trees or rock are left alone, and so are photos where no dust shows.
3. Replaces the spot with matching pixels from right beside it, blended so gradients and edges carry on through.
4. Writes the JPEG back without recompressing it. Blocks with no repair are identical to the original, as are EXIF, colour profile and embedded previews. A photo with nothing to repair is copied byte for byte.

Cleaned files can be up to about 20% smaller. That is tighter lossless packing, not lost quality.

## Limits

- JPEG only. RAW (NEF, CR2, ...), HEIC and PNG are ignored.
- Photos must be uncropped 3:2, or the map does not line up. Other shapes are passed through unchanged.
- Dust too faint to show on a white wall at f/22 is not in the map.

## When the dust changes

Edit `DUST` in `dust.js`. Each entry is `[x, y, strength]`, in pixels on a 1620 x 1080 landscape frame. Strength is roughly how much darker (%) the spot is at a small aperture such as f/16. `cfg.minContrast` sets how faint a spot may be and still be repaired.

Run the checks with `node test.js`.
