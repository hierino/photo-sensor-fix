# Sensor dust remover

Removes the dust spots that sit in the same place on every photo from one camera, but only where they are visible.

## Use it

**In a browser:** open `index.html` (double-click works, nothing to install), drop in photos, a folder or a zip, check the result, then press **Save Photos** (the button says how many). Photos are processed on your own device, and any number can be added at once.

To check a photo, press **Check Repairs** under it to go through them close up, biggest first, and **Done** to finish. Tapping a circle goes straight to that repair. Hold the photo to see the original, or switch between **Original** and **Cleaned**. You can also tap or pinch to zoom, drag to look around, and swipe to the next photo. On a keyboard, the left and right arrows go through the repairs and Esc zooms out. **Options** has **Save Only Changed Photos**, **Remove This Photo** (leaves it out of what is saved, without touching the file; **Undo** puts it back) and **Remove All Photos**. A photo added twice is cleaned once. The list marks the photos you have saved.

On a powerful PC, turn on **Full Speed** in the options to work on one photo per processor core (up to 16) instead of 3. Allow about 350 MB of memory per 24-megapixel photo; if memory runs short it slows down by itself. This needs the hosted page or the artifact, since browsers allow a page opened straight from disk only one photo at a time.

Zips are read a photo at a time, so large ones are fine. Password-protected zips are not supported. More than about 1.5 GB of results is saved as several zips.

**On an iPhone:** open the hosted page (below) in Safari, tap Share, then **Add to Home Screen**. It then opens like an app and works offline or on a weak signal. The screen stays on while photos are being checked. Tap **Choose Photos**, then the blue save button, then **Save Images** in the share sheet to put the cleaned copies in Photos. Large batches are saved 20 at a time.

To get one zip instead, turn on **Save as Zip** in **Options**, then tap the save button and choose **Save to Files**. It holds the same photos the button would save otherwise: all of them, or only the changed ones, without any you removed. If making a big zip takes a while, the button changes to **Save Zip** and needs one more tap. More than about 300 MB is saved as several zips. On a computer, several photos are always saved as a zip.

**Whole folder from a terminal** (needs [Node.js](https://nodejs.org)):

```
node clean.js path/to/photos
```

Cleaned copies go to `path/to/photos/cleaned`, or wherever `-o other-folder` says. Originals are never modified. Several photos are cleaned at once, as many as the processor and memory comfortably allow; `-j 4` sets the number yourself, and `-j 1` does one at a time.

**On an iPhone:** open the hosted page in Safari, then **Share > Add to Home Screen**. iOS reads some settings only at that moment, so an icon added before 29 December 2026 has to be deleted and added again to lose the blur under the clock and the gap at the bottom. Save your photos first.

## Hosting the page

The page is plain files with no server side, so any static host works. With GitHub Pages: **Settings > Pages > Deploy from a branch**, pick the branch and `/ (root)`. Pages needs a public repository or a paid GitHub plan. Whoever has the address can open the tool, but photos stay on the device that opens it.

## What it does to a photo

1. Looks only at the positions in the dust map (`DUST` at the top of `dust.js`), scaled to the photo and turned for portrait shots.
2. Works out how dust looks in this photo. The same speck is small and dark at f/22 but wide and faint at f/8, so all the specks are compared together to find the shadow size, and a slight stretch of the pattern that depends on the lens. The f-number stored in the photo is used as a hint, not relied on. If the pattern as a whole does not show, the photo is left alone.
3. Repairs a position only if there is a dark spot there of about the size and darkness that speck should have, and it stands out from its surroundings. Spots hidden by grass, trees or rock are left alone.
4. Repairs it. A wide, faint shadow is brightened by exactly the light the dust took, which keeps the photo's own detail and grain. A small, dark spot is replaced with matching pixels from right beside it, blended so gradients and edges carry on through.
5. Writes the JPEG back without recompressing it. Blocks with no repair are identical to the original. A photo with nothing to repair is copied byte for byte.

Cleaned files can be up to about 20% smaller. That is tighter lossless packing, not lost quality. A photo with a preview stored after the image, as many cameras do, keeps its size: the preview stays exactly where the camera's notes say it is.

## What is kept with a photo

Everything the camera or an editor wrote in the file: date and time, camera, lens, exposure, location, the maker's own notes, captions, ratings, copyright, colour profile and previews. It is copied as it is, not read and rewritten, so nothing depends on this tool knowing a camera. This holds however photos are added or saved.

- **The file's own date** (what a folder shows as "modified") is kept in zips, in the share sheet and by `clean.js`. A browser gives a photo downloaded by itself today's date, and a page cannot change that. The date taken, inside the photo, is right either way.
- **File names** stay exactly the same. The one exception is two photos with the same name and folder in one zip: the second gets a number, such as `IMG_1 (2).jpg`, so that neither is lost. The Photos app on an iPhone may show its own names; a zip keeps the originals.
- **Location on an iPhone:** iOS can remove it before the page gets the photo. In the photo picker, tap **Options** and make sure **Location** is on.

## Limits

- JPEG only. RAW (NEF, CR2, ...), HEIC and PNG are ignored.
- Photos must be uncropped 3:2, or the map does not line up. Other shapes are passed through unchanged.
- Dust too fine to show against clear sky at f/32 is not in the map.
- A mark in the scene that sits exactly on a dust position and has just the right size and darkness can be taken for dust. In tests with made-up positions that happened about 3 times in 1,000.

## When the dust changes

Edit `DUST` in `dust.js`. Each entry is `[x, y, area]`, in pixels on a 1620 x 1080 landscape frame. Area is the size of the speck itself; most are 0.5 to 5, and the largest here are 24. `cfg.minContrast` sets how faint a spot may be and still be repaired.

Run the checks with `node test.js`.
