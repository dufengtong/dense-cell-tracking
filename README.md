# Dense cell tracking

A project on tracking crowded cells in 2D time-lapse microscopy images.

## Viewer

A web page for checking cell tracking frame by frame, with outlines, trajectories and lineage trees. It opens a TIFF image and a TrackMate XML from your computer. The files are read in the browser and are never uploaded.

See [how to use it](visualization/viewer/README.md).

## Data

The data are unpublished and are not part of this repository. [data/data.ipynb](data/data.ipynb) shows how they are loaded.

## Notebooks

Notebooks are committed without outputs. Run this once in each new clone (needs `jq`):

```
git config filter.strip-notebook.clean "jq --indent 1 '(.cells[] | select(.cell_type == \"code\")) |= (.outputs = [] | .execution_count = null)'"
git config filter.strip-notebook.smudge cat
git config filter.strip-notebook.required true
```
