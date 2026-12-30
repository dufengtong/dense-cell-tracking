// Time ruler, playhead and lineage tree. The visible time range is independent of the
// image zoom and never changes on its own.
import { trackLabel } from '../format.js';

const MARGIN = 28;
const ROW = 30;
const BAR = 18;
const MIN_SPAN = 6;
const NS = 'http://www.w3.org/2000/svg';

export class Timeline {
  constructor(area, { onFrame, onBranch }) {
    this.area = area;
    this.ruler = area.querySelector('#ruler');
    this.scroll = area.querySelector('#tree-scroll');
    this.tree = area.querySelector('#tree');
    this.playhead = area.querySelector('#playhead');
    this.onFrame = onFrame;
    this.onBranch = onBranch;
    this.state = null;
    this.bind();
    new ResizeObserver(() => this.draw()).observe(area);
  }

  reset() {
    this.state = null;
    this.key = '';
    this.ruler.replaceChildren();
    this.tree.replaceChildren();
    this.playhead.hidden = true;
  }

  get last() { return this.state.dataset.images.shape.t - 1; }
  get width() { return Math.max(1, this.area.clientWidth - 2 * MARGIN); }
  x(frame) { return MARGIN + ((frame - this.range[0]) / (this.range[1] - this.range[0])) * this.width; }
  frameAt(px) { return this.range[0] + ((px - MARGIN) / this.width) * (this.range[1] - this.range[0]); }

  // Leave half a frame at both ends so that the first and last bars are not cut.
  fit() {
    if (!this.state) return;
    this.range = [-0.5, this.last + 0.5];
    this.draw();
  }

  setRange(start, span) {
    const full = this.last + 1;
    span = Math.min(full, Math.max(Math.min(MIN_SPAN, full), span));
    start = Math.min(this.last + 0.5 - span, Math.max(-0.5, start));
    this.range = [start, start + span];
    this.draw();
  }

  zoom(factor, px = MARGIN + this.width / 2) {
    if (!this.state) return;
    const span = this.range[1] - this.range[0];
    const next = Math.min(this.last + 1, Math.max(MIN_SPAN, span * factor));
    const anchor = this.frameAt(px);
    this.setRange(anchor - ((anchor - this.range[0]) * next) / span, next);
  }

  bind() {
    let drag = null;
    let startY = 0;
    const local = (e) => e.clientX - this.area.getBoundingClientRect().left;
    const scrub = (px) => this.onFrame(Math.min(this.last, Math.max(0, Math.round(this.frameAt(px)))));
    this.area.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.state) return;
      const px = local(e);
      startY = e.clientY;
      const onRuler = this.ruler.contains(e.target);
      const nearPlayhead = Math.abs(px - this.x(this.state.frame)) <= 5;
      drag = {
        px,
        range: this.range,
        scrollTop: this.scroll.scrollTop,
        mode: onRuler || nearPlayhead ? 'scrub' : 'pan',
        moved: false,
        branch: e.target.closest?.('.bar')?.dataset.track,
      };
      this.area.setPointerCapture(e.pointerId);
      if (onRuler) scrub(px);
    });
    this.area.addEventListener('pointermove', (e) => {
      if (!drag || !this.state) return;
      const px = local(e);
      if (!drag.moved && Math.hypot(px - drag.px, e.clientY - startY) < 3) return;
      drag.moved = true;
      if (drag.mode === 'scrub') scrub(px);
      else {
        const span = drag.range[1] - drag.range[0];
        this.scroll.scrollTop = drag.scrollTop - (e.clientY - startY); // for families taller than the panel
        this.setRange(drag.range[0] - ((px - drag.px) / this.width) * span, span);
      }
    });
    this.area.addEventListener('pointerup', () => {
      if (drag && !drag.moved && drag.branch && this.state) this.onBranch(Number(drag.branch), Math.round(this.frameAt(drag.px)));
      drag = null;
    });
    this.area.addEventListener('pointercancel', () => { drag = null; });
    this.area.addEventListener('wheel', (e) => {
      if (!this.state) return;
      e.preventDefault();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
        const span = this.range[1] - this.range[0];
        this.setRange(this.range[0] + ((e.deltaX || e.deltaY) / this.width) * span, span);
      } else {
        this.zoom(Math.exp(Math.max(-200, Math.min(200, e.deltaY)) * 0.003), local(e));
      }
    }, { passive: false });
  }

  render(state) {
    const isNew = this.state?.dataset !== state.dataset;
    this.state = state;
    if (isNew) this.fit();
    else this.draw();
  }

  draw() {
    if (!this.state) return;
    const { frame, trackId } = this.state;
    const x = this.x(frame);
    this.playhead.hidden = x < MARGIN - 1 || x > MARGIN + this.width + 1;
    this.playhead.style.left = `${x}px`;
    // During playback only the playhead moves; the rest is redrawn when it changes.
    const key = [this.range, this.area.clientWidth, this.area.clientHeight, trackId].join('|');
    if (key === this.key) return;
    this.key = key;
    this.drawRuler();
    this.drawTree();
  }

  ticks() {
    const perFrame = this.width / (this.range[1] - this.range[0]);
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => s * perFrame >= 45) ?? 2000;
    const frames = [];
    for (let f = Math.max(0, Math.ceil(this.range[0] / step) * step); f <= Math.min(this.last, this.range[1]); f += step) frames.push(f);
    // Always label the last frame, replacing a tick that would touch it.
    if (this.range[1] >= this.last && frames.at(-1) !== this.last) {
      if (frames.length && (this.last - frames.at(-1)) * perFrame < 30) frames.pop();
      frames.push(this.last);
    }
    return frames;
  }

  drawRuler() {
    this.ruler.replaceChildren(
      svg('line', { x1: MARGIN, x2: MARGIN + this.width, y1: 33.5, y2: 33.5, class: 'tick' }),
      ...this.ticks().flatMap((f) => [
        svg('line', { x1: this.x(f), x2: this.x(f), y1: 27, y2: 34, class: 'tick' }),
        svg('text', { x: this.x(f), y: 15, 'text-anchor': 'middle' }, String(f)),
      ]),
    );
  }

  drawTree() {
    const { dataset, trackId } = this.state;
    const rows = trackId === null ? new Map() : layoutFamily(dataset, trackId);
    const count = rows.size ? Math.floor(Math.max(...rows.values())) + 1 : 0;
    const visible = this.area.clientHeight - 34;
    const height = Math.max(visible, count * ROW + 12);
    this.tree.setAttribute('height', height);
    const top = (height - count * ROW) / 2;
    const y = (id) => top + (rows.get(id) + 0.5) * ROW;
    const items = this.ticks().map((f) => svg('line', { x1: this.x(f), x2: this.x(f), y1: 0, y2: height, class: 'grid' }));
    if (!rows.size) {
      items.push(svg('text', { x: '50%', y: visible / 2, 'text-anchor': 'middle', class: 'hint' }, 'Select a track to show its lineage'));
    }
    const left = MARGIN - 8;
    const right = MARGIN + this.width + 8;
    const clip = (v) => Math.min(right, Math.max(left, v));
    const labels = [];
    for (const id of rows.keys()) {
      const track = dataset.tracks.get(id);
      for (const child of track.children) {
        const [x1, x2] = [this.x(track.end + 0.3), this.x(dataset.tracks.get(child).start - 0.3)];
        const mid = (x1 + x2) / 2;
        if (x2 >= left && x1 <= right) items.push(svg('path', { d: `M${x1} ${y(id)}H${mid}V${y(child)}H${x2}`, class: 'link' }));
      }
      const [x1, x2] = [clip(this.x(track.start - 0.3)), clip(this.x(track.end + 0.3))];
      if (x2 <= x1) continue;
      items.push(svg('rect', {
        x: x1, y: y(id) - BAR / 2, width: x2 - x1, height: BAR, class: `bar${id === trackId ? ' self' : ''}`, 'data-track': id,
      }));
      const fits = x2 - x1 > 36;
      labels.push(svg('text', { x: fits ? x1 + 8 : x2 + 5, y: y(id) + 4.5, class: fits ? 'on-bar' : '' }, trackLabel(id)));
    }
    this.tree.replaceChildren(...items, ...labels);
  }
}

// Row of each track in the family: leaves take one row each, parents sit between their
// children. The layout depends only on the family, not on the frame or the selected member.
export function layoutFamily(dataset, trackId) {
  const family = dataset.familyOf(trackId);
  const rows = new Map();
  let next = 0;
  const place = (id) => {
    const { children } = dataset.tracks.get(id);
    children.forEach(place);
    rows.set(id, children.length ? (rows.get(children[0]) + rows.get(children.at(-1))) / 2 : next++);
  };
  family.filter((id) => !family.includes(dataset.tracks.get(id).parent)).forEach(place);
  return rows;
}

function svg(tag, attributes, text) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text !== undefined) node.textContent = text;
  return node;
}
