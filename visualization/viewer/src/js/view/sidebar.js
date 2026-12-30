// Track list, selected-track details and channel controls.
// File content is always inserted as text, never as HTML.
import { autoContrast } from '../data/channels.js';
import { trackLabel } from '../format.js';

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export class Sidebar {
  constructor({ onSelect, onChange }) {
    this.onSelect = onSelect;
    this.onChange = onChange;
    this.keys = {};
    $('track-list').addEventListener('click', (e) => {
      const row = e.target.closest('.row');
      if (row) onSelect(Number(row.dataset.track));
    });
  }

  reset() {
    this.keys = {};
    this.dataset = null;
    for (const id of ['track-count', 'track-list', 'selected-body', 'channel-rows']) $(id).replaceChildren();
  }

  // Rebuild a part only when something it shows has changed.
  changed(part, ...values) {
    const key = JSON.stringify(values);
    if (this.keys[part] === key) return false;
    this.keys[part] = key;
    return true;
  }

  render(state) {
    if (state.dataset !== this.dataset) {
      this.reset();
      this.dataset = state.dataset;
    }
    this.renderList(state);
    this.renderSelected(state);
    if (this.changed('channels', state.channels)) this.renderChannels(state);
  }

  renderList(state) {
    const { dataset, frame, search, currentOnly, trackId } = state;
    if (this.changed('list', search, currentOnly, currentOnly && frame)) {
      const ids = dataset.trackIds.filter((id) =>
        trackLabel(id).includes(search) && (!currentOnly || dataset.tracks.get(id).byFrame.has(frame)));
      const rows = ids.map((id) => {
        const { start, end } = dataset.tracks.get(id);
        const row = el('div', { className: 'row', role: 'option' },
          el('span', { textContent: trackLabel(id) }), el('span', { textContent: `${start} – ${end}` }));
        row.dataset.track = id;
        row.ariaSelected = String(id === trackId);
        return row;
      });
      $('track-list').replaceChildren(...(rows.length ? rows : [el('p', { textContent: 'No matching tracks' })]));
      $('track-count').textContent = ids.length === dataset.tracks.size ? ids.length : `${ids.length} of ${dataset.tracks.size}`;
    }
    if (this.changed('list-selection', trackId)) {
      for (const row of $('track-list').querySelectorAll('.row')) {
        const isSelected = Number(row.dataset.track) === trackId;
        row.ariaSelected = String(isSelected);
        if (isSelected) row.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  renderSelected({ dataset, trackId, untracked }) {
    if (!this.changed('selected', trackId, untracked?.objectId)) return;
    const body = $('selected-body');
    if (untracked) {
      body.replaceChildren(list([
        ['Status', 'Untracked'], ['Spot ID', String(untracked.objectId)], ['Frame', String(untracked.frame)],
      ]));
      return;
    }
    if (trackId === null) {
      body.replaceChildren(el('p', { className: 'quiet', textContent: 'Click a cell or a track.' }));
      return;
    }
    const track = dataset.tracks.get(trackId);
    const link = (id) => el('button', { textContent: trackLabel(id), onclick: () => this.onSelect(id) });
    body.replaceChildren(list([
      ['Track ID', el('span', { className: 'self', textContent: trackLabel(trackId) })],
      ['Lineage ID', track.sourceLineageId === null ? '—' : String(track.sourceLineageId)],
      ['Parent', track.parent === null ? '—' : link(track.parent)],
      ['Children', ...(track.children.length ? track.children.map(link) : ['—'])],
      ['Start', String(track.start)],
      ['End', String(track.end)],
      ['Duration', `${track.duration} frame${track.duration === 1 ? '' : 's'}`],
    ]));
  }

  renderChannels(state) {
    const focused = $('channel-rows').contains(document.activeElement) ? document.activeElement.ariaLabel : null;
    const head = el('div', { className: 'channel head' }, el('span'), el('span', { textContent: 'Min' }), el('span', { textContent: 'Max' }), el('span'));
    $('channel-rows').replaceChildren(head, ...state.channels.map((channel, c) => {
      const update = (patch) => this.onChange((s) => { s.channels = s.channels.map((ch, i) => (i === c ? { ...ch, ...patch } : ch)); });
      const dot = el('span', { className: 'dot' });
      dot.style.background = `rgb(${channel.color.join(',')})`;
      const visible = el('input', { type: 'checkbox', checked: channel.visible, onchange: (e) => update({ visible: e.target.checked }) });
      const limit = state.dataset.images.maxValue;
      const bound = (name, valid) => el('input', {
        type: 'number', min: 0, max: limit, value: channel[name], ariaLabel: `${channel.name} ${name}`,
        onchange: (e) => {
          const value = Number(e.target.value);
          // Reject values that would leave an empty or reversed range.
          if (e.target.value !== '' && value >= 0 && value <= limit && valid(value)) update({ [name]: value });
          else e.target.value = channel[name];
        },
      });
      return el('div', { className: 'channel' },
        el('label', { className: 'check' }, visible, dot, channel.name),
        bound('min', (v) => v < channel.max),
        bound('max', (v) => v > channel.min),
        el('button', {
          textContent: 'Auto', title: `Auto contrast for ${channel.name}`,
          onclick: () => update(autoContrast(state.dataset.images, c, channel.role)),
        }));
    }));
    if (focused) [...$('channel-rows').querySelectorAll('input')].find((node) => node.ariaLabel === focused)?.focus();
    $('peek-hint').hidden = !state.channels.some((c) => c.role === 'brightfield');
  }
}

function list(pairs) {
  const dl = el('dl');
  for (const [name, ...values] of pairs) dl.append(el('dt', { textContent: name }), el('dd', {}, ...values));
  return dl;
}
