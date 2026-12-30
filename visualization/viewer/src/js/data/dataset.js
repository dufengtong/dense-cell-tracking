// Combines Images, Segmentation and one Tracking Result, checks that they fit
// together, and builds the indexes used by the views. Knows no file format.
import { InputError } from './errors.js';

export function buildDataset(images, { segmentation, result, expected, issues }) {
  const allIssues = [...issues];
  checkMatch(images, segmentation, expected, allIssues);

  const objectsByFrame = Array.from({ length: images.shape.t }, () => []);
  const objects = new Map();
  const key = (frame, objectId) => `${frame}:${objectId}`;
  for (const item of segmentation) {
    const object = { ...item, trackId: null };
    objects.set(key(item.frame, item.objectId), object);
    objectsByFrame[item.frame].push(object);
  }

  const tracks = new Map();
  for (const row of result.lineage) {
    tracks.set(row.trackId, {
      id: row.trackId,
      parent: row.parentTrackId,
      sourceLineageId: row.sourceLineageId,
      children: [],
      objects: [],
      byFrame: new Map(),
    });
  }
  for (const { frame, objectId, trackId } of result.tracking) {
    const object = objects.get(key(frame, objectId));
    const track = tracks.get(trackId);
    object.trackId = trackId;
    track.objects.push(object);
    track.byFrame.set(frame, object);
  }
  for (const track of tracks.values()) {
    track.objects.sort((a, b) => a.frame - b.frame);
    track.start = track.objects[0].frame;
    track.end = track.objects.at(-1).frame;
    track.duration = track.end - track.start + 1;
    if (track.parent !== null) tracks.get(track.parent).children.push(track.id);
  }

  // A family is one lineage of the source file, or one tree if the source has no lineage IDs.
  const families = new Map();
  for (const track of tracks.values()) {
    track.children.sort((a, b) => a - b);
    let root = track;
    while (root.parent !== null) root = tracks.get(root.parent);
    track.family = track.sourceLineageId !== null ? `source:${track.sourceLineageId}` : `root:${root.id}`;
    if (!families.has(track.family)) families.set(track.family, []);
    families.get(track.family).push(track.id);
  }

  return {
    images,
    objectsByFrame,
    tracks,
    trackIds: [...tracks.keys()].sort((a, b) => a - b),
    familyOf: (trackId) => families.get(tracks.get(trackId)?.family) ?? [],
    issues: allIssues,
    stats: {
      spots: segmentation.length,
      withoutOutline: segmentation.filter((s) => s.geometry.type !== 'polygon').length,
      untracked: segmentation.length - result.tracking.length,
      tracks: tracks.size,
      lineages: families.size,
      divisions: [...tracks.values()].filter((t) => t.children.length > 1).length,
    },
  };
}

function checkMatch({ shape }, segmentation, expected, issues) {
  const hint = 'Choose the TIFF and XML from the same experiment.';
  if (expected) {
    for (const [name, xml, tiff] of [
      ['width', expected.width, shape.x],
      ['height', expected.height, shape.y],
      ['number of frames', expected.frames, shape.t],
    ]) {
      if (Number.isFinite(xml) && xml !== tiff) {
        throw new InputError(`The files do not match: the ${name} is ${tiff} in the TIFF and ${xml} in the XML.`, hint);
      }
    }
  }
  const late = segmentation.find((s) => s.frame >= shape.t);
  if (late) {
    throw new InputError(`The files do not match: spot ${late.objectId} is in frame ${late.frame}, but the last TIFF frame is ${shape.t - 1}.`, hint);
  }
  const outside = segmentation.filter((s) => s.x < -0.5 || s.y < -0.5 || s.x > shape.x - 0.5 || s.y > shape.y - 0.5);
  if (outside.length > segmentation.length * 0.05) {
    throw new InputError(`The files do not match: ${outside.length} of ${segmentation.length} spots lie outside the image.`, hint);
  }
  for (const s of outside) issues.push(`Spot ${s.objectId} in frame ${s.frame} lies outside the image.`);
}

// The frame of `track` closest to `frame` (the earlier one on a tie).
export function nearestFrame(track, frame) {
  let best = track.objects[0].frame;
  for (const { frame: f } of track.objects) {
    if (Math.abs(f - frame) < Math.abs(best - frame)) best = f;
  }
  return best;
}
