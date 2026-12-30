// Reader for uncompressed ImageJ hyperstacks. Produces the shared `Images` module:
//   { shape: {t, c, y, x}, dtype, maxValue, plane(t, c) -> Uint8Array | Uint16Array }
// Original intensities are kept. Contrast is applied only at display time.
import { InputError } from './errors.js';

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4 };
const HOST_LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const RESAVE = 'Open the image in Fiji and save it with File > Save As > Tiff.';

const fail = (message, hint = '') => new InputError(message, hint, 'tiff');

export function readTiff(buffer) {
  try {
    return parse(buffer);
  } catch (error) {
    if (error instanceof RangeError) {
      throw fail('The TIFF file is damaged or incomplete.', 'Copy the original file again and retry.');
    }
    throw error;
  }
}

function parse(buffer) {
  const view = new DataView(buffer);
  const order = view.getUint16(0);
  if (order !== 0x4d4d && order !== 0x4949) throw fail('This is not a TIFF file.', RESAVE);
  const little = order === 0x4949;
  const magic = view.getUint16(2, little);
  if (magic === 43) throw fail('BigTIFF files are not supported.', RESAVE);
  if (magic !== 42) throw fail('This is not a TIFF file.', RESAVE);

  const pages = [];
  const seen = new Set();
  let offset = view.getUint32(4, little);
  while (offset !== 0) {
    if (seen.has(offset)) throw fail('The TIFF page list is damaged (it loops).', RESAVE);
    seen.add(offset);
    const { tags, next } = readDirectory(view, offset, little);
    pages.push(tags);
    offset = next;
  }
  if (!pages.length) throw fail('The TIFF file contains no images.', RESAVE);

  const width = pages[0].get(256)?.[0];
  const height = pages[0].get(257)?.[0];
  const bits = pages[0].get(258)?.[0] ?? 1;
  if (!width || !height) throw fail('The TIFF file has no valid image size.', RESAVE);
  if (bits !== 8 && bits !== 16) throw fail(`${bits}-bit images are not supported.`, 'Use an 8-bit or 16-bit image.');

  const dims = hyperstackDims(pages[0].get(270) ?? '', pages.length);
  const bytesPerPlane = (width * height * bits) / 8;
  const strips = pages.map((tags, i) => checkPage(tags, i, { width, height, bits, bytesPerPlane }, buffer.byteLength));

  return {
    shape: { t: dims.frames, c: dims.channels, y: height, x: width },
    dtype: `uint${bits}`,
    maxValue: 2 ** bits - 1,
    // ImageJ stores pages with the channel changing fastest, then time.
    plane(t, c) {
      if (!(t >= 0 && t < dims.frames && c >= 0 && c < dims.channels)) throw new Error(`No plane t=${t}, c=${c}`);
      return decodePlane(buffer, strips[t * dims.channels + c], bytesPerPlane, bits, little);
    },
  };
}

function readDirectory(view, offset, little) {
  const count = view.getUint16(offset, little);
  const tags = new Map();
  for (let i = 0; i < count; i++) {
    const entry = offset + 2 + i * 12;
    const tag = view.getUint16(entry, little);
    const type = view.getUint16(entry + 2, little);
    const n = view.getUint32(entry + 4, little);
    const size = TYPE_SIZE[type];
    if (!size || tag > 339) continue;
    const start = n * size <= 4 ? entry + 8 : view.getUint32(entry + 8, little);
    if (start + n * size > view.byteLength) throw new RangeError('tag value outside file');
    if (type === 2) {
      tags.set(tag, new TextDecoder().decode(new Uint8Array(view.buffer, start, n)).replace(/\0+$/, ''));
      continue;
    }
    const values = [];
    for (let k = 0; k < n; k++) {
      const p = start + k * size;
      values.push(size === 1 ? view.getUint8(p) : size === 2 ? view.getUint16(p, little) : view.getUint32(p, little));
    }
    tags.set(tag, values);
  }
  return { tags, next: view.getUint32(offset + 2 + count * 12, little) };
}

function hyperstackDims(description, pageCount) {
  if (!description.startsWith('ImageJ=')) {
    throw fail('The TIFF has no ImageJ dimension information, so time and channels cannot be told apart.', RESAVE);
  }
  const number = (key) => Number(description.match(new RegExp(`^${key}=(\\d+)`, 'm'))?.[1] ?? 1);
  const channels = number('channels');
  const slices = number('slices');
  const frames = number('frames');
  if (slices > 1) {
    throw fail(
      `The TIFF has ${slices} Z slices and ${frames} time point(s). Only 2D time series are supported.`,
      'If the Z axis is really time, correct it in Fiji with Image > Properties, then save the file.',
    );
  }
  if (channels * frames !== pageCount) {
    throw fail(`The TIFF describes ${channels} channels x ${frames} frames but contains ${pageCount} pages.`, RESAVE);
  }
  return { channels, frames };
}

function checkPage(tags, index, expected, fileSize) {
  const at = `Page ${index + 1} of the TIFF`;
  const compression = tags.get(259)?.[0] ?? 1;
  if (compression !== 1) throw fail('Compressed TIFF files are not supported.', RESAVE);
  if ((tags.get(277)?.[0] ?? 1) !== 1) throw fail('RGB TIFF files are not supported.', 'Use a multi-channel hyperstack.');
  if ((tags.get(339)?.[0] ?? 1) !== 1) throw fail('Only unsigned integer images are supported.', 'Convert the image to 16-bit in Fiji.');
  if (tags.get(256)?.[0] !== expected.width || tags.get(257)?.[0] !== expected.height || (tags.get(258)?.[0] ?? 1) !== expected.bits) {
    throw fail(`${at} has a different size or bit depth from page 1.`, RESAVE);
  }
  const offsets = tags.get(273);
  const counts = tags.get(279);
  if (!offsets || !counts || offsets.length !== counts.length) throw fail(`${at} has an unsupported layout.`, RESAVE);
  if (counts.reduce((a, b) => a + b, 0) < expected.bytesPerPlane) throw new RangeError('short page');
  if (offsets.some((offset, i) => offset + counts[i] > fileSize)) throw new RangeError('page outside file');
  return offsets.map((offset, i) => ({ offset, length: counts[i] }));
}

function decodePlane(buffer, strips, byteLength, bits, little) {
  const bytes = new Uint8Array(byteLength);
  let filled = 0;
  for (const { offset, length } of strips) {
    const n = Math.min(length, byteLength - filled);
    bytes.set(new Uint8Array(buffer, offset, n), filled);
    filled += n;
  }
  if (bits === 8) return bytes;
  if (little !== HOST_LITTLE) {
    for (let i = 0; i < byteLength; i += 2) {
      const first = bytes[i];
      bytes[i] = bytes[i + 1];
      bytes[i + 1] = first;
    }
  }
  return new Uint16Array(bytes.buffer);
}
