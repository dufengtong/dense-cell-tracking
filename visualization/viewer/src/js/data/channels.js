// Channel names, colours and contrast.

const THREE = [
  { name: 'Red', role: 'fluorescence', color: [255, 0, 0], visible: true },
  { name: 'Green', role: 'fluorescence', color: [0, 255, 0], visible: true },
  { name: 'Brightfield', role: 'brightfield', color: [255, 255, 255], visible: false },
];

// The red / green / brightfield order is a convention of this project's sparse 2D data,
// used only for 3-channel images. Other channel counts get neutral names.
export function defaultChannels(images) {
  const n = images.shape.c;
  const base = n === 3 ? THREE : Array.from({ length: n }, (_, i) => ({
    name: `Channel ${i}`, role: 'unknown', color: [255, 255, 255], visible: i === 0,
  }));
  return base.map((channel, c) => ({ ...channel, ...autoContrast(images, c, channel.role) }));
}

// Estimate one display range from frames spread over the whole movie, so the range is the
// same in every frame. Zeros are left out because background subtraction creates many.
export function autoContrast(images, c, role, samples = 12) {
  const { t } = images.shape;
  const n = Math.min(samples, t);
  const histogram = new Uint32Array(images.maxValue + 1);
  for (let i = 0; i < n; i++) {
    const frame = n === 1 ? 0 : Math.round((i * (t - 1)) / (n - 1));
    for (const value of images.plane(frame, c)) histogram[value]++;
  }
  histogram[0] = 0;
  const total = histogram.reduce((a, b) => a + b, 0);
  if (!total) return { min: 0, max: 1 };
  const percentile = (p) => {
    let count = 0;
    for (let v = 0; v < histogram.length; v++) {
      count += histogram[v];
      if (count >= p * total) return v;
    }
    return images.maxValue;
  };
  let min = percentile(role === 'fluorescence' ? 0.25 : 0.005);
  let max = percentile(0.995);
  if (max <= min) {
    // Constant channel: keep a valid, non-empty range.
    max = Math.min(images.maxValue, min + 1);
    min = max - 1;
  }
  return { min, max };
}

// Composite the visible channels of one frame into an ImageData-compatible RGBA array.
export function composite(images, frame, channels) {
  const { x, y } = images.shape;
  const sums = new Float32Array(x * y * 3);
  channels.forEach((channel, c) => {
    if (!channel.visible) return;
    const plane = images.plane(frame, c);
    const scale = 1 / (channel.max - channel.min);
    const [r, g, b] = channel.color;
    for (let i = 0, k = 0; i < plane.length; i++, k += 3) {
      const v = Math.min(1, Math.max(0, (plane[i] - channel.min) * scale));
      if (v === 0) continue;
      sums[k] += v * r;
      sums[k + 1] += v * g;
      sums[k + 2] += v * b;
    }
  });
  const rgba = new Uint8ClampedArray(x * y * 4);
  for (let i = 0, k = 0; i < rgba.length; i += 4, k += 3) {
    rgba[i] = sums[k];
    rgba[i + 1] = sums[k + 1];
    rgba[i + 2] = sums[k + 2];
    rgba[i + 3] = 255;
  }
  return rgba;
}
