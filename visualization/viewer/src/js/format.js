// Text shown for a track ID.
export const trackLabel = (id) => String(id).padStart(3, '0');

// Keep in step with --selected and --family in style.css.
export const COLORS = { selected: '#22d3e6', family: '#b79cf0', other: 'rgba(255,255,255,0.6)' };

// 'selected', 'family' or 'other', relative to the selected track.
export function relation(state, trackId) {
  if (state.trackId === null || trackId === null) return 'other';
  if (trackId === state.trackId) return 'selected';
  return state.dataset.tracks.get(trackId).family === state.dataset.tracks.get(state.trackId).family ? 'family' : 'other';
}

// Whether the overlay range (All / Selected / Lineage) includes a track.
export function inScope(state, trackId) {
  const r = relation(state, trackId);
  return state.scope === 'all' || r === 'selected' || (state.scope === 'lineage' && r === 'family');
}
