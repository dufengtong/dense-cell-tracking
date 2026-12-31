// Image canvas: raw image, outlines, trajectories and zoom.
// The spatial view (scale, tx, ty) lives here and is changed only by the wheel, Fit and resizing.
import { composite } from '../data/channels.js';
import { COLORS, inScope, relation, trackLabel } from '../format.js';

const MAX_SCALE = 60;

// Outline widths in screen pixels. Each outline has a dark edge, to stay visible on brightfield.
const OUTLINE = { color: '#ffffff', edge: 'rgba(0,0,0,0.75)', other: 2, selected: 3, highlight: 3.5 };

export class ImageView {
  constructor(canvas, tooltip, { onPick }) {
    this.canvas = canvas;
    this.tooltip = tooltip;
    this.onPick = onPick;
    this.ctx = canvas.getContext('2d');
    this.bitmap = document.createElement('canvas');
    this.reset();
    this.bindPointer();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  reset() {
    this.state = null;
    this.bitmapKey = '';
    this.bitmap.width = this.bitmap.height = 0;
    this.view = { scale: 1, tx: 0, ty: 0 };
    this.fitted = true;
    this.hover = null;
    this.tooltip.hidden = true;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  // Pixel centres are at integer coordinates, so pixel 0 covers -0.5 to 0.5.
  toScreen(x, y) {
    const { scale, tx, ty } = this.view;
    return [(x + 0.5) * scale + tx, (y + 0.5) * scale + ty];
  }

  toImage(px, py) {
    const { scale, tx, ty } = this.view;
    return [(px - tx) / scale - 0.5, (py - ty) / scale - 0.5];
  }

  fitScale() {
    const { x, y } = this.state.dataset.images.shape;
    return Math.min(this.canvas.clientWidth / x, this.canvas.clientHeight / y);
  }

  fit() {
    if (!this.state || !this.canvas.clientWidth || !this.canvas.clientHeight) return;
    this.setView(0, 0, 0);
  }

  // The only place that changes the view. The image is never smaller than Fit. Along each axis it
  // is centred if it is smaller than the canvas, and otherwise covers the canvas without a gap.
  setView(scale, tx, ty) {
    const { x, y } = this.state.dataset.images.shape;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const fitScale = this.fitScale();
    this.fitted = scale <= fitScale;
    if (this.fitted) scale = fitScale;
    const place = (offset, room) => (room >= 0 ? room / 2 : Math.min(0, Math.max(room, offset)));
    this.view = { scale, tx: place(tx, w - x * scale), ty: place(ty, h - y * scale) };
    this.draw();
  }

  resize() {
    const ratio = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.canvas.clientWidth * ratio);
    this.canvas.height = Math.round(this.canvas.clientHeight * ratio);
    if (this.fitted) this.fit();
    else this.setView(this.view.scale, this.view.tx, this.view.ty);
  }

  zoomAt(px, py, factor) {
    const scale = Math.max(this.fitScale(), Math.min(MAX_SCALE, this.view.scale * factor));
    const k = scale / this.view.scale;
    this.setView(scale, px - (px - this.view.tx) * k, py - (py - this.view.ty) * k);
  }

  bindPointer() {
    const { canvas } = this;
    let press = null;
    const local = (e) => {
      const box = canvas.getBoundingClientRect();
      return [e.clientX - box.left, e.clientY - box.top];
    };
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (!this.state) return;
      const lines = e.deltaMode === 1 ? 16 : 1;
      const delta = Math.max(-200, Math.min(200, e.deltaY * lines));
      this.zoomAt(...local(e), Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.002)));
    }, { passive: false });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0 && this.state) press = local(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.state) return;
      const [px, py] = local(e);
      this.setHover(this.objectAt(px, py), px, py);
    });
    // Dragging does not move the image, and a press that moved is not a click.
    canvas.addEventListener('pointerup', (e) => {
      const [px, py] = local(e);
      if (press && this.state && Math.hypot(px - press[0], py - press[1]) < 4) {
        const object = this.objectAt(px, py);
        if (object) this.onPick(object);
      }
      press = null;
    });
    canvas.addEventListener('pointercancel', () => { press = null; });
    canvas.addEventListener('pointerleave', () => { press = null; this.setHover(null); });
    canvas.addEventListener('dblclick', (e) => { if (this.state && !this.objectAt(...local(e))) this.fit(); });
  }

  // All objects can be picked, also those hidden by the overlay range; hovering outlines them.
  objectAt(px, py) {
    const [x, y] = this.toImage(px, py);
    let best = null;
    let bestDistance = Infinity;
    for (const object of this.state.dataset.objectsByFrame[this.state.frame]) {
      const distance = Math.hypot(object.x - x, object.y - y);
      const reach = Math.max(object.radius ?? 0, 6 / this.view.scale);
      const hit = object.geometry.type === 'polygon' ? insidePolygon(object.geometry.points, x, y) : distance <= reach;
      if (hit && distance < bestDistance) [best, bestDistance] = [object, distance];
    }
    return best;
  }

  setHover(object, px, py) {
    if (object !== this.hover) {
      this.hover = object;
      this.canvas.classList.toggle('over', !!object);
      if (this.state) this.draw();
    }
    this.tooltip.hidden = !object;
    if (!object) return;
    const name = object.trackId === null ? 'Untracked' : `Track ${trackLabel(object.trackId)}`;
    this.tooltip.textContent = `${name} · Spot ${object.objectId}`;
    this.tooltip.style.left = `${Math.min(px + 14, this.canvas.clientWidth - 170)}px`;
    this.tooltip.style.top = `${Math.min(py + 14, this.canvas.clientHeight - 30)}px`;
  }

  render(state) {
    const isNew = this.state?.dataset !== state.dataset;
    if (this.state?.frame !== state.frame) this.setHover(null);
    this.state = state;
    if (isNew) this.fit();
    else this.draw();
  }

  updateBitmap(channels) {
    const { dataset, frame } = this.state;
    const key = JSON.stringify([frame, channels.map((c) => [c.visible, c.min, c.max])]);
    if (key === this.bitmapKey) return;
    const { x, y } = dataset.images.shape;
    this.bitmap.width = x;
    this.bitmap.height = y;
    this.bitmap.getContext('2d').putImageData(new ImageData(composite(dataset.images, frame, channels), x, y), 0, 0);
    this.bitmapKey = key;
  }

  draw() {
    const { ctx, state } = this;
    if (!state) return;
    const ratio = window.devicePixelRatio || 1;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, this.canvas.clientWidth, this.canvas.clientHeight);
    if (state.layers.raw || state.peek) {
      // While B is held, only brightfield is drawn. The channel settings are not touched.
      const channels = state.peek
        ? state.channels.map((c) => ({ ...c, visible: c.role === 'brightfield' }))
        : state.channels;
      this.updateBitmap(channels);
      const { scale, tx, ty } = this.view;
      ctx.imageSmoothingEnabled = scale < 1;
      ctx.drawImage(this.bitmap, tx, ty, this.bitmap.width * scale, this.bitmap.height * scale);
    }
    if (state.layers.trajectory) this.drawTrajectories();
    const objects = state.dataset.objectsByFrame[state.frame];
    if (state.layers.segmentation) {
      // Draw the selected family last so that neighbours do not cover it.
      const rank = { other: 0, family: 1, selected: 2 };
      objects.filter((o) => inScope(state, o.trackId))
        .sort((a, b) => rank[relation(state, a.trackId)] - rank[relation(state, b.trackId)])
        .forEach((o) => this.drawObject(o));
    }
    if (this.hover) this.drawOutline(this.hover, OUTLINE.color, OUTLINE.highlight);
  }

  drawObject(object) {
    const { ctx, state } = this;
    const kind = relation(state, object.trackId);
    const picked = state.untracked?.objectId === object.objectId;
    if (kind === 'other') return this.drawOutline(object, OUTLINE.color, picked ? OUTLINE.highlight : OUTLINE.other);
    this.drawOutline(object, COLORS[kind], OUTLINE.selected);
    const [x, y] = this.toScreen(object.x, object.y);
    const right = object.geometry.type === 'polygon'
      ? object.geometry.points.reduce((m, v, i) => (i % 2 ? m : Math.max(m, v)), -Infinity) - object.x
      : object.radius ?? 0;
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.fillStyle = COLORS[kind];
    const at = [trackLabel(object.trackId), x + right * this.view.scale + 7, y];
    ctx.strokeText(...at);
    ctx.fillText(...at);
  }

  drawOutline(object, color, width) {
    const { ctx } = this;
    ctx.beginPath();
    const { type, points } = object.geometry;
    const [x, y] = this.toScreen(object.x, object.y);
    if (type === 'polygon') {
      for (let i = 0; i < points.length; i += 2) ctx.lineTo(...this.toScreen(points[i], points[i + 1]));
      ctx.closePath();
    } else if (type === 'circle') {
      ctx.setLineDash([5, 4]); // position and size only, not a real outline
      ctx.arc(x, y, object.radius * this.view.scale, 0, 2 * Math.PI);
    } else {
      ctx.arc(x, y, 3, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
    }
    for (const [style, lineWidth] of [[OUTLINE.edge, width + 2], [color, width]]) {
      ctx.strokeStyle = style;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  drawTrajectories() {
    const { ctx, state } = this;
    ctx.lineCap = 'round';
    for (const { kind, points } of trajectories(state)) {
      ctx.strokeStyle = ctx.fillStyle = COLORS[kind];
      ctx.lineWidth = kind === 'other' ? 1.25 : 2.25;
      points.forEach((p, i) => {
        const [x, y] = this.toScreen(p.x, p.y);
        ctx.globalAlpha = p.alpha;
        const before = points[i - 1];
        ctx.beginPath();
        if (before && before.frame === p.frame - 1) { // never bridge missing frames
          ctx.moveTo(...this.toScreen(before.x, before.y));
          ctx.lineTo(x, y);
          ctx.stroke();
        }
        if (p.frame === state.frame) {
          ctx.beginPath();
          ctx.arc(x, y, 2.5, 0, 2 * Math.PI);
          ctx.fill();
        }
      });
    }
    ctx.globalAlpha = 1;
  }
}

// One path per track in the overlay range. A tail covers the current frame and the
// `tail - 1` frames before it, and fades with age.
export function trajectories(state) {
  const { dataset, frame, trajectory: { mode, tail } } = state;
  const paths = [];
  for (const id of dataset.trackIds) {
    if (!inScope(state, id)) continue;
    const objects = dataset.tracks.get(id).objects;
    const shown = mode === 'full' ? objects : objects.filter((o) => o.frame <= frame && o.frame > frame - tail);
    if (!shown.length) continue;
    paths.push({
      trackId: id,
      kind: relation(state, id),
      points: shown.map((o) => ({ frame: o.frame, x: o.x, y: o.y, alpha: mode === 'full' ? 0.85 : 1 - (frame - o.frame) / tail })),
    });
  }
  return paths;
}

export function insidePolygon(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [points[i], points[i + 1], points[j], points[j + 1]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
