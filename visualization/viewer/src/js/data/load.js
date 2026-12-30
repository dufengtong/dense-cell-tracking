// Turns two local files into a dataset. To support another source, add an adapter that
// returns the same structure as readTrackMate() and choose it here.
import { InputError } from './errors.js';
import { readTiff } from './tiff.js';
import { readTrackMate } from './trackmate.js';
import { buildDataset } from './dataset.js';

export function fileKind(file) {
  if (/\.tiff?$/i.test(file.name)) return 'tiff';
  if (/\.xml$/i.test(file.name)) return 'xml';
  return null;
}

const stem = (name) => name.replace(/\.[^.]+$/, '');

// `onStep(text)` reports progress. `isCurrent()` turns false when a newer load has started.
export async function loadDataset(tiffFile, xmlFile, onStep, isCurrent) {
  const step = async (text) => {
    onStep(text);
    await new Promise((resolve) => setTimeout(resolve, 20)); // let the browser paint
    if (!isCurrent()) throw new DOMException('Replaced by a newer load', 'AbortError');
  };
  await step('Reading tracking file…');
  const text = new TextDecoder().decode(await read(xmlFile, 'xml', () => {}));
  await step('Parsing spots and links…');
  const adapted = readTrackMate(text);
  await step('Reading image…');
  const buffer = await read(tiffFile, 'tiff', (p) => isCurrent() && onStep(`Reading image… ${Math.round(p * 100)}%`));
  await step('Checking image and tracks…');
  const dataset = buildDataset(readTiff(buffer), adapted);
  if (stem(tiffFile.name) !== stem(xmlFile.name)) {
    dataset.issues.unshift('The two file names differ. Check that they come from the same experiment.');
  }
  return dataset;
}

function read(file, kind, onProgress) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new InputError(
      `The browser could not read the ${kind === 'tiff' ? 'TIFF' : 'XML'} file.`,
      'The file may have moved or changed. Choose it again.', kind));
    reader.readAsArrayBuffer(file);
  });
}
