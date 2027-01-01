# Sensor dust remover

Removes the dust spots that sit in the same place on every photo from one camera, but only where they are visible.

## Use it

**In a browser:** open `index.html` (double-click works, nothing to install), pick the dust pattern (see below), drop in photos, a folder or a zip, check the result, then press **Save Photos** (the button says how many). Photos are processed on your own device, and any number can be added at once.

To check a photo, press **Check Repairs** under it to go through them close up, biggest first, and **Done** to finish. Tapping a circle goes straight to that repair. Hold the photo to see the original, or switch between **Original** and **Cleaned**. You can also tap or pinch to zoom, drag to look around, and swipe to the next photo. On a keyboard, the left and right arrows go through the repairs and Esc zooms out. **Options** has **Save Only Changed Photos**, **Remove This Photo** (leaves it out of what is saved, without touching the file; **Undo** puts it back) and **Remove All Photos**. A photo added twice is cleaned once. The list marks the photos you have saved.

On a powerful PC, turn on **Full Speed** in the options to work on one photo per processor core (up to 16) instead of 3. Allow about 350 MB of memory per 24-megapixel photo; if memory runs short it slows down by itself. This needs the hosted page or the artifact, since browsers allow a page opened straight from disk only one photo at a time.

Zips are read a photo at a time, so large ones are fine. Password-protected zips are not supported. More than about 1.5 GB of results is saved as several zips.

**On an iPhone:** open the hosted page (below) in Safari, tap Share, then **Add to Home Screen**. It then opens like an app and works offline or on a weak signal. The screen stays on while photos are being checked. Tap **Choose Photos**, then the blue save button, then **Save Images** in the share sheet to put the cleaned copies in Photos. Large batches are saved 20 at a time.

To get one zip instead, turn on **Save as Zip** in **Options**, then tap the save button and choose **Save to Files**. It holds the same photos the button would save otherwise: all of them, or only the changed ones, without any you removed. If making a big zip takes a while, the button changes to **Save Zip** and needs one more tap. More than about 300 MB is saved as several zips. On a computer, several photos are always saved as a zip.

**Whole folder from a terminal** (needs [Node.js](https://nodejs.org)):

```
node clean.js path/to/photos
```

Cleaned copies go to `path/to/photos/cleaned`, or wherever `-o other-folder` says. Originals are never modified. Several photos are cleaned at once, as many as the processor and memory comfortably allow; `-j 4` sets the number yourself, and `-j 1` does one at a time. `-p "New Zealand"` chooses the dust pattern, from those in `patterns.js`.

**On an iPhone:** open the hosted page in Safari, then **Share > Add to Home Screen**. iOS reads some settings only at that moment, so an icon added before 29 December 2026 has to be deleted and added again to lose the blur under the clock and the gap at the bottom. Save your photos first.

## Dust patterns

Dust moves now and then, so photos from another time can need another pattern. **Dust pattern** on the opening page has the ones to choose from; the choice applies to all the photos added, and is remembered. **New Zealand** is built in.

**Add New Pattern…** works one out from the photos themselves:

1. Give it a name and choose photos that have the dust. **Ideally 100 or more, and at least 40.** They should be uncropped JPEGs from one camera, taken while the dust was the same, of different scenes, with plain areas (sky, water, snow, fog) in different parts of the frame. f/11 to f/22 shows dust best.
2. Add a white wall photo if there is one from that time. It is not needed.
3. Press **Find Pattern**. It takes about 1 to 3 seconds a photo, less on a computer, where several are read at once; **Full Speed** uses nearly every processor core.

The result shows where the specks are, and shades the parts of the frame that no photo showed plainly. Dust there cannot be found, so add photos with plain sky or water in those parts. The pattern is then in the list, on that device only.

**Save Diagnostic File** saves the pattern as a text file that tells an AI agent how to add it to the app for good. Doing it by hand is one command:

```
node add-pattern.js path/to/dust-pattern-iceland-2023.txt
```

It has the places and sizes of the specks, how sure each one is, and the f-numbers of the photos. It has no photos, file names, dates taken or locations.

How it works: scenery moves from photo to photo and dust does not. The photos are lined up and added together, and places that stay darker than their surroundings in one photo after another are measured in each photo, at the size and darkness that dust would have at its f-number. How many places would turn up by chance is measured too, by adding the photos up wrongly shifted. Doubtful places are kept rather than dropped, since a place in the pattern is repaired only in photos where a speck of the right size shows there. If hardly any place is beyond doubt, it says that there is no pattern.

How complete it is, tested with the New Zealand pattern simulated on real scenes by other photographers:

| Photos | Specks of area 2 or more (95) | Area 1 to 2 (140) | Smaller (185) | Places that were not dust |
|---|---|---|---|---|
| 20 | 64 | 46 | 7 | 6 |
| 40 | 88 | 98 | 50 | 28 |
| 80 | 90 | 109 | 56 | 36 |
| 160 | 94 | 121 | 74 | 38 |

### When the dust has changed

Each batch is compared with the pattern it was cleaned with. If dark spots keep turning up in one place that is not in the pattern, or specks of it no longer show where they should, a button above the list says so: **9 new specks, 14 gone**. It opens a map of them, and nothing changes until you choose:

- **Add** the new ones, **remove** those gone, or both.
- **Update** a pattern you made, or save the result as a **new pattern**. A built-in pattern such as New Zealand always stays as it is, since photos from before still need it.
- Then **Clean All Photos Again** to repair the new specks in this batch too, and **Save Diagnostic File** to have the pattern added to the app for good.

If the pattern does not show at all in photos that should show it, it says that instead, and offers another pattern or to work out a new one. Photos from another camera do that, or from after the sensor was cleaned, but so do photos that have been through this app before.

It speaks up only when there is hardly any doubt, and needs several photos with plain areas for that:

- **New:** at least 3 photos that show different scenery have a dark spot in the same place, each as dark as one and the same speck would be at its f-number. What could match by chance is measured in the batch itself. Photos of the same view, from a tripod or a burst, count as one, for a speck as well as against it, as anything that stands still would look like dust.
- **Gone:** at least 4 photos should have shown the speck clearly, and none does. A speck too faint to be sure about, close to others, or right at the edge of the frame is never called gone. Fewer than three gone, with nothing new, is mentioned only if one of them is big.

Photos stored upright by another program count only towards specks that are gone. All of this stays on the device, like the photos.

## Hosting the page

The page is plain files with no server side, so any static host works. With GitHub Pages: **Settings > Pages > Deploy from a branch**, pick the branch and `/ (root)`. Pages needs a public repository or a paid GitHub plan. Whoever has the address can open the tool, but photos stay on the device that opens it.

## What it does to a photo

1. Looks only at the positions in the chosen dust pattern (`patterns.js`), scaled to the photo and turned for portrait shots.
2. Works out how dust looks in this photo. The same speck is small and dark at f/22 but wide and faint at f/8, so all the specks are compared together to find the shadow size, and a slight stretch of the pattern that depends on the lens. The f-number stored in the photo is used as a hint, not relied on. Dust comes and goes, so if the pattern as a whole does not show, one big speck is enough, if it has just the right shape and darkness in an even area. Otherwise the photo is left alone.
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
- Photos must be uncropped 3:2, or the pattern does not line up. Other shapes are passed through unchanged.
- Dust too fine to show against clear sky at f/32 is not in the New Zealand pattern. One worked out by the app also misses specks that no photo showed plainly.
- A mark in the scene that sits exactly on a dust position and has just the right size and darkness can be taken for dust. In tests with made-up positions that happened about 3 times in 1,000.

## Files

`jpeg.js` reads and writes JPEGs, `dust.js` finds and repairs dust, `learn.js` works out a new pattern, `changes.js` finds out whether the dust has changed, `patterns.js` holds the patterns, `zip.js` reads and writes zips, `worker.js` runs them beside the page, and `index.html` is the page.

An entry in `patterns.js` is a name and a list of `[x, y, area]`, in pixels on a 1620 x 1080 landscape frame. Area is the size of the speck itself; most are 0.5 to 5. `cfg.minContrast` in `dust.js` sets how faint a spot may be and still be repaired.

Run the checks with `node test.js`.
