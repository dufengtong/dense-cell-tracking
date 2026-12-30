// TrackMate XML adapter: the only module that knows the TrackMate format.
//
// Output (all coordinates in image pixels, pixel centres at integers):
//   segmentation  [{ frame, objectId, x, y, radius, geometry }]
//                 geometry = { type: 'polygon', points: Float64Array [x0, y0, ...] }
//                          | { type: 'circle' } | { type: 'point' }
//   result        { tracking: [{ frame, objectId, trackId }],
//                   lineage:  [{ trackId, parentTrackId | null, sourceLineageId | null }] }
//   expected      { width, height, frames, imageName }  as stated by the XML, or null
//   issues        [string]  problems that do not stop loading
import { InputError } from './errors.js';

const fail = (message, hint = 'Check that this is a complete TrackMate XML file.') => new InputError(message, hint, 'xml');

export function readTrackMate(text) {
  if (/<!DOCTYPE/i.test(text)) throw fail('XML files with a DOCTYPE are not supported.');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw fail('The XML file is damaged or incomplete.');
  if (doc.documentElement.nodeName !== 'TrackMate') throw fail('This XML file was not written by TrackMate.');

  const issues = [];
  const { expected, pixelWidth, pixelHeight } = readImageInfo(doc);
  const segmentation = readSpots(doc, pixelWidth, pixelHeight, issues);
  const spots = new Map(segmentation.map((s) => [s.objectId, s]));
  const edges = readEdges(doc, spots, issues);
  return { segmentation, result: buildTracks(spots, edges, issues), expected, issues };
}

function numberAttr(node, name) {
  const raw = node.getAttribute(name);
  return raw === null || raw.trim() === '' ? NaN : Number(raw);
}

function idAttr(node, name, what) {
  const value = numberAttr(node, name);
  if (!Number.isSafeInteger(value)) throw fail(`${what} has a missing or invalid ${name}.`);
  return value;
}

function readImageInfo(doc) {
  const node = doc.querySelector('Settings > ImageData');
  if (!node) return { expected: null, pixelWidth: 1, pixelHeight: 1 };
  if (numberAttr(node, 'nslices') > 1) throw fail('The XML describes a 3D image. Only 2D time series are supported.', 'Choose the XML of a 2D experiment.');
  const size = (name) => {
    const value = numberAttr(node, name);
    return value > 0 ? value : 1;
  };
  return {
    expected: {
      width: numberAttr(node, 'width'),
      height: numberAttr(node, 'height'),
      frames: numberAttr(node, 'nframes'),
      imageName: node.getAttribute('filename') ?? '',
    },
    pixelWidth: size('pixelwidth'),
    pixelHeight: size('pixelheight'),
  };
}

function readSpots(doc, pixelWidth, pixelHeight, issues) {
  const spots = [];
  const seen = new Set();
  for (const node of doc.querySelectorAll('Model > AllSpots Spot')) {
    const objectId = idAttr(node, 'ID', 'A spot');
    if (seen.has(objectId)) throw fail(`Spot ${objectId} appears more than once.`);
    seen.add(objectId);
    const frame = idAttr(node, 'FRAME', `Spot ${objectId}`);
    if (frame < 0) throw fail(`Spot ${objectId} has a negative frame number.`);
    // TrackMate positions are in physical units.
    const x = numberAttr(node, 'POSITION_X') / pixelWidth;
    const y = numberAttr(node, 'POSITION_Y') / pixelHeight;
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw fail(`Spot ${objectId} has no valid position.`);
    const rawRadius = numberAttr(node, 'RADIUS') / pixelWidth;
    const radius = rawRadius > 0 && Number.isFinite(rawRadius) ? rawRadius : null;
    spots.push({ frame, objectId, x, y, radius, geometry: readGeometry(node, objectId, x, y, radius, pixelWidth, pixelHeight, issues) });
  }
  if (!spots.length) throw fail('The XML contains no spots.');
  return spots;
}

function readGeometry(node, id, x, y, radius, pixelWidth, pixelHeight, issues) {
  const text = node.textContent.trim();
  if (text) {
    // Vertices are offsets from the spot centre: x1 y1 x2 y2 ...
    const values = text.split(/\s+/).map(Number);
    if (values.length >= 6 && values.length % 2 === 0 && values.every(Number.isFinite)) {
      return { type: 'polygon', points: Float64Array.from(values, (v, i) => (i % 2 ? y + v / pixelHeight : x + v / pixelWidth)) };
    }
    issues.push(`Spot ${id}: the outline is not valid, so only its position is shown.`);
  }
  return { type: radius ? 'circle' : 'point' };
}

// Read links and orient them forward in time. Nothing is guessed from positions.
function readEdges(doc, spots, issues) {
  const edges = [];
  const seen = new Set();
  const lineageOf = new Map();
  for (const track of doc.querySelectorAll('Model > AllTracks > Track')) {
    const lineageId = idAttr(track, 'TRACK_ID', 'A track');
    for (const node of track.querySelectorAll('Edge')) {
      let source = idAttr(node, 'SPOT_SOURCE_ID', `A link in lineage ${lineageId}`);
      let target = idAttr(node, 'SPOT_TARGET_ID', `A link in lineage ${lineageId}`);
      const name = `Lineage ${lineageId}, link ${source} -> ${target}`;
      if (!spots.has(source) || !spots.has(target)) {
        issues.push(`${name}: spot ${spots.has(source) ? target : source} does not exist. The link was ignored.`);
        continue;
      }
      const gap = spots.get(target).frame - spots.get(source).frame;
      if (gap === 0) {
        issues.push(`${name}: both spots are in frame ${spots.get(source).frame}. The link was ignored.`);
        continue;
      }
      if (gap < 0) {
        issues.push(`${name}: the link points back in time. It was read in the forward direction.`);
        [source, target] = [target, source];
      }
      if (Math.abs(gap) > 1) issues.push(`${name}: the link skips ${Math.abs(gap) - 1} frame(s).`);
      const key = `${source}>${target}`;
      if (seen.has(key)) {
        issues.push(`${name}: this link is repeated. It was used once.`);
        continue;
      }
      seen.add(key);
      for (const id of [source, target]) {
        const known = lineageOf.get(id);
        if (known !== undefined && known !== lineageId) issues.push(`Spot ${id} belongs to lineages ${known} and ${lineageId}.`);
        else lineageOf.set(id, lineageId);
      }
      edges.push({ source, target });
    }
  }
  return { edges, lineageOf };
}

// Cut the spot graph into tracks. A track is a chain of one-to-one links; it ends
// before a division, and each daughter starts a new track.
function buildTracks(spots, { edges, lineageOf }, issues) {
  const next = new Map();
  const previous = new Map();
  const push = (map, key, value) => (map.has(key) ? map.get(key).push(value) : map.set(key, [value]));
  for (const { source, target } of edges) {
    push(next, source, target);
    push(previous, target, source);
  }
  const outOf = (id) => next.get(id) ?? [];
  const into = (id) => previous.get(id) ?? [];
  const at = (id) => `Lineage ${lineageOf.get(id)}, frame ${spots.get(id).frame}, spot ${id}`;

  const chains = [];
  for (const id of lineageOf.keys()) {
    if (outOf(id).length > 2) issues.push(`${at(id)}: splits into ${outOf(id).length} branches.`);
    if (into(id).length > 1) issues.push(`${at(id)}: ${into(id).length} branches merge here. A new track starts without a parent.`);
    const continues = into(id).length === 1 && outOf(into(id)[0]).length === 1;
    if (continues) continue;
    const members = [id];
    let last = id;
    while (outOf(last).length === 1 && into(outOf(last)[0]).length === 1) {
      last = outOf(last)[0];
      members.push(last);
    }
    chains.push({ first: id, members, parentSpot: into(id).length === 1 ? into(id)[0] : null });
  }

  // Deterministic IDs: lineage, then start frame, then first spot ID.
  chains.sort((a, b) =>
    lineageOf.get(a.first) - lineageOf.get(b.first)
    || spots.get(a.first).frame - spots.get(b.first).frame
    || a.first - b.first);
  const trackOf = new Map();
  chains.forEach((chain, i) => chain.members.forEach((id) => trackOf.set(id, i + 1)));

  return {
    tracking: [...trackOf].map(([objectId, trackId]) => ({ frame: spots.get(objectId).frame, objectId, trackId })),
    lineage: chains.map((chain, i) => ({
      trackId: i + 1,
      parentTrackId: chain.parentSpot === null ? null : trackOf.get(chain.parentSpot),
      sourceLineageId: lineageOf.get(chain.first),
    })),
  };
}
