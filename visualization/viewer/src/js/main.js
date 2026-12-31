// Application state and wiring. Current frame, selected track and image view are three
// independent pieces of state; the image view is kept inside ImageView.
import { loadDataset, fileKind } from './data/load.js';
import { InputError } from './data/errors.js';
import { defaultChannels } from './data/channels.js';
import { nearestFrame } from './data/dataset.js';
import { ImageView } from './view/image-view.js';
import { Timeline } from './view/timeline.js';
import { Sidebar } from './view/sidebar.js';
import { trackLabel } from './format.js';

const $ = (id) => document.getElementById(id);
const FRAMES_PER_SECOND = 8;

const initialState = () => ({
  dataset: null,
  frame: 0,
  trackId: null,
  untracked: null,
  scope: 'all',
  layers: { raw: true, segmentation: true, trajectory: false },
  trajectory: { mode: 'tail', tail: 8 },
  channels: [],
  peek: false,
  playing: false,
  search: '',
  currentOnly: false,
});

let state = initialState();
let pending = {}; // files chosen so far: { tiff, xml }
let loadId = 0;
let timer = null;
let queued = false;

const image = new ImageView($('canvas'), $('tooltip'), { onPick: pickObject });
const timeline = new Timeline($('time-area'), {
  onFrame: (frame) => { setPlaying(false); setFrame(frame); },
  onBranch: (id, frame) => selectTrack(id, frame),
});
const sidebar = new Sidebar({
  // Clicking the selected track again clears the selection.
  onSelect: (id) => (id === state.trackId ? clearSelection() : selectTrack(id)),
  onChange: change,
});

function change(update) {
  update(state);
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; render(); });
}

function render() {
  const { dataset } = state;
  const ready = !!dataset;
  document.querySelectorAll('#toolbar input, #toolbar select, #toolbar button, #timebar button, #tracks input')
    .forEach((node) => { node.disabled = !ready; });
  $('layer-raw').checked = state.layers.raw;
  $('layer-seg').checked = state.layers.segmentation;
  $('layer-traj').checked = state.layers.trajectory;
  $('traj-mode').value = state.trajectory.mode;
  $('traj-mode').disabled = !ready || !state.layers.trajectory;
  $('tail').disabled = !ready || !state.layers.trajectory || state.trajectory.mode !== 'tail';
  $('tail-box').classList.toggle('off', $('tail').disabled);
  $('current-only').checked = state.currentOnly;
  for (const button of $('scope').children) {
    button.ariaPressed = String(button.dataset.scope === state.scope);
    if (button.dataset.scope !== 'all') button.disabled = state.trackId === null;
  }
  $('play').classList.toggle('playing', state.playing);
  $('play').ariaLabel = state.playing ? 'Pause' : 'Play';
  $('empty').hidden = ready;
  $('note').hidden = true;
  $('lineage-title').textContent = 'Lineage';
  $('frame-readout').textContent = 'Frame –';
  if (!ready) return;

  $('frame-readout').textContent = `Frame ${state.frame} / ${dataset.images.shape.t - 1}`;
  const track = dataset.tracks.get(state.trackId);
  if (track) {
    if (track.sourceLineageId !== null) $('lineage-title').textContent = `Lineage ${track.sourceLineageId}`;
    if (!track.byFrame.has(state.frame)) {
      $('note').textContent = `Track ${trackLabel(track.id)} is not present in this frame`;
      $('note').hidden = false;
    }
  }
  sidebar.render(state);
  image.render({ ...state });
  timeline.render({ ...state });
}

// ---- Time and selection ----

function setFrame(frame) {
  if (!state.dataset) return;
  const last = state.dataset.images.shape.t - 1;
  change((s) => { s.frame = Math.min(last, Math.max(0, frame)); });
}

function setPlaying(playing) {
  if (playing === state.playing || (playing && !state.dataset)) return;
  clearInterval(timer);
  change((s) => { s.playing = playing; });
  if (!playing) return;
  const last = state.dataset.images.shape.t - 1;
  if (state.frame >= last) setFrame(0);
  timer = setInterval(() => {
    if (state.frame >= last) setPlaying(false);
    else setFrame(state.frame + 1);
  }, 1000 / FRAMES_PER_SECOND);
}

// Stay on `frame` if the track exists there, otherwise go to its closest frame.
function selectTrack(trackId, frame = state.frame) {
  const track = state.dataset.tracks.get(trackId);
  change((s) => {
    if (s.trackId !== trackId) s.scope = 'lineage';
    s.trackId = trackId;
    s.untracked = null;
    s.frame = nearestFrame(track, frame);
  });
}

function pickObject(object) {
  if (object.trackId !== null) return selectTrack(object.trackId);
  change((s) => { s.trackId = null; s.untracked = object; s.scope = 'all'; });
}

function clearSelection() {
  change((s) => { s.trackId = null; s.untracked = null; s.scope = 'all'; });
}

// ---- Opening files ----

function showMessage(title, text, isError = false) {
  $('empty').classList.toggle('error', isError);
  $('empty-title').textContent = title;
  $('empty-text').textContent = text;
}

// Ask for other files. An open dataset stays open until a complete pair is chosen.
function prompt(title, text, isError = false) {
  if (state.dataset) setStatus(`${title}. ${text}`);
  else showMessage(title, text, isError);
}

function setStatus(text, ok = false) {
  $('status').textContent = text;
  $('status').classList.toggle('ok', ok);
}

// Drop the open dataset and everything derived from it.
function closeDataset() {
  setPlaying(false);
  state = initialState();
  image.reset();
  timeline.reset();
  sidebar.reset();
  $('search').value = '';
  $('tail').value = state.trajectory.tail;
  $('filename').textContent = '';
  $('issues').hidden = true;
  $('issues').open = false;
  $('issues').querySelector('ul').replaceChildren();
  setStatus('');
  render();
}

async function openFiles(files) {
  if (!files.length) return;
  const chosen = {};
  for (const file of files) {
    const kind = fileKind(file);
    if (!kind) return prompt('This file type is not supported', `${file.name} is not a .tif, .tiff or .xml file.`, true);
    if (chosen[kind]) return prompt('Too many files', 'Choose one TIFF and one XML file.', true);
    chosen[kind] = file;
  }
  const id = ++loadId; // cancels a load that is still running
  pending = { ...pending, ...chosen };
  if (!pending.tiff || !pending.xml) {
    const have = pending.tiff ?? pending.xml;
    return prompt(pending.tiff ? 'Now choose the TrackMate XML' : 'Now choose the TIFF image', `Selected: ${have.name}`);
  }

  const { tiff, xml } = pending;
  closeDataset();
  showMessage('Opening files', `${tiff.name}\n${xml.name}`);
  const isCurrent = () => id === loadId;
  try {
    const dataset = await loadDataset(tiff, xml, (text) => { setStatus(text); $('empty-title').textContent = text; }, isCurrent);
    if (!isCurrent()) return;
    pending = {};
    $('filename').textContent = tiff.name;
    $('filename').title = `${tiff.name}\n${xml.name}`;
    showIssues(dataset.issues);
    setStatus('Loaded', true);
    change((s) => { s.dataset = dataset; s.channels = defaultChannels(dataset.images); });
  } catch (error) {
    if (!isCurrent() || error.name === 'AbortError') return;
    // Keep the file that is fine, so that only the other one must be chosen again.
    pending = error.file === 'tiff' ? { xml } : error.file === 'xml' ? { tiff } : {};
    setStatus('');
    const known = error instanceof InputError;
    if (!known) console.error(error);
    const kept = pending.tiff ?? pending.xml;
    showMessage(
      known ? error.message : 'The files could not be opened.',
      [known ? error.hint : 'Check that both files are complete.', kept && `${kept.name} is still selected.`].filter(Boolean).join(' '),
      true,
    );
  }
}

function showIssues(issues) {
  $('issues').hidden = !issues.length;
  $('issues').querySelector('summary').textContent = `${issues.length} notice${issues.length === 1 ? '' : 's'}`;
  $('issues').querySelector('ul').replaceChildren(...issues.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
}

// ---- Controls ----

for (const id of ['open', 'empty-open']) $(id).onclick = () => $('files').click();
$('files').onchange = (e) => {
  const files = [...e.target.files];
  e.target.value = ''; // allows choosing the same file again
  openFiles(files);
};
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); openFiles([...e.dataTransfer.files]); });

$('search').oninput = (e) => change((s) => { s.search = e.target.value.trim(); });
$('current-only').onchange = (e) => change((s) => { s.currentOnly = e.target.checked; });
$('layer-raw').onchange = (e) => change((s) => { s.layers.raw = e.target.checked; });
$('layer-seg').onchange = (e) => change((s) => { s.layers.segmentation = e.target.checked; });
$('layer-traj').onchange = (e) => change((s) => { s.layers.trajectory = e.target.checked; });
$('traj-mode').onchange = (e) => {
  change((s) => { s.trajectory = { ...s.trajectory, mode: e.target.value }; });
  e.target.blur(); // give the arrow keys back to frame stepping
};
$('tail').onchange = (e) => {
  const tail = Math.round(Number(e.target.value));
  if (tail >= 1) change((s) => { s.trajectory = { ...s.trajectory, tail }; });
  e.target.value = tail >= 1 ? tail : state.trajectory.tail;
};
$('scope').onclick = (e) => { if (e.target.dataset.scope) change((s) => { s.scope = e.target.dataset.scope; }); };
$('fit').onclick = () => image.fit();
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('play').onclick = () => setPlaying(!state.playing);
$('time-in').onclick = () => timeline.zoom(1 / 1.5);
$('time-out').onclick = () => timeline.zoom(1.5);
$('time-fit').onclick = () => timeline.fit();

function step(delta) {
  setPlaying(false);
  setFrame(state.frame + delta);
}

const isTyping = (node) => node.matches?.('input[type=text], input[type=number], select');

window.addEventListener('keydown', (e) => {
  if (isTyping(e.target)) {
    if (e.key === 'Escape' || (e.key === 'Enter' && e.target.type === 'number')) e.target.blur();
    return;
  }
  if (!state.dataset || e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (e.code === 'Space' || key === 'p') {
    if (!e.repeat) setPlaying(!state.playing);
  } else if (key === 'b') {
    if (!state.peek && state.channels.some((c) => c.role === 'brightfield')) change((s) => { s.peek = true; });
  } else if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === 'ArrowRight') step(1);
  else if (e.key === 'Escape') clearSelection();
  else return;
  e.preventDefault();
});
const endPeek = () => { if (state.peek) change((s) => { s.peek = false; }); };
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && state.dataset && !isTyping(e.target)) e.preventDefault(); // no click on a focused button
  if (e.key.toLowerCase() === 'b') endPeek();
});
window.addEventListener('blur', endPeek);
document.addEventListener('visibilitychange', () => { if (document.hidden) endPeek(); });

render();

// Read access for tests and debugging in the browser console.
window.viewer = { get state() { return state; }, image, timeline };
