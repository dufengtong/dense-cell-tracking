# Cell tracking viewer

A web page for checking 2D cell tracking frame by frame: image, outlines, trajectories, divisions and lineage tree. It is read-only and runs entirely in the browser. The image and tracking files are never uploaded.

## Use it

1. Open [the page](https://dufengtong.github.io/dense-cell-tracking/) and click **Open Local Data**.
2. Select the TIFF image and its TrackMate XML together, or one after the other.
3. Click a cell, or a track in the list. The tree of its lineage appears below.

| Input | Action |
|---|---|
| Left / Right | Previous / next frame |
| Space or P | Play / pause |
| Hold B | Show brightfield only |
| Click the selected track in the list again, or Esc | Clear the selection and show all cells |
| Wheel on the image | Zoom at the mouse position. To see another area, zoom out and zoom in there |
| Double-click empty image area, or Fit | Show the whole image |
| Drag the playhead or the ruler | Change the frame |
| Wheel / drag on the tree | Zoom / pan in time; drag up or down if the tree is tall |

Dashed circles are spots without an outline in the XML. They show position and size only.

## Supported files

- **Image**: uncompressed ImageJ TIFF, 8 or 16 bit, 2D over time, one or more channels. With exactly 3 channels, they are shown as red, green and brightfield.
- **Tracking**: TrackMate XML. Its `TRACK_ID` is a whole lineage and is shown as Lineage ID. The viewer cuts each lineage at its divisions and numbers the pieces 1, 2, 3, ... as Track ID, ordered by lineage, start frame and first spot ID. The same file always gives the same numbers.

Time is shown in frames and positions in pixels.

## Develop

There are no runtime dependencies and no bundler. `build.py` copies a fixed list of files from `src/` to `dist/`, so add new source files to `FILES` there.

```
python build.py
python -m http.server --directory dist      # open http://localhost:8000

pip install -r tests/requirements.txt       # tests need Google Chrome
python -m pytest tests                      # invented data
```

A push to `main` that changes this folder tests, builds and publishes `dist/` through [the Pages workflow](../../.github/workflows/viewer-pages.yml).

## Structure

| Module | Content |
|---|---|
| Images | `shape {t, c, y, x}`, `dtype`, `plane(t, c)` with the original intensities |
| Segmentation | `frame, objectId, x, y, radius, geometry` (polygon, circle or point) |
| Tracking | `frame, objectId, trackId` |
| Lineage | `trackId, parentTrackId, sourceLineageId`; no parent is `null`, and 0 is a valid lineage |

Images and Segmentation are shared. Tracking and Lineage together form one tracking result.

- `src/js/data/tiff.js` reads Images. `src/js/data/trackmate.js` is the only file that knows TrackMate.
- `src/js/data/dataset.js` checks that the parts match and builds the indexes used by the views.
- `src/js/view/` draws the image, timeline and sidebar. `src/js/main.js` holds the state.

To support another tracking format, write an adapter that returns the same structure as `readTrackMate()` and select it in `src/js/data/load.js`. The views do not change.
