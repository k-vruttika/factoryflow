// Pure helpers for the 3D twin: layout → scene positions, playback → the frame at a moment.

/** Canvas pixels per scene unit (the Line Designer's grid is 20 px; a machine is 160 px wide). */
export const PX_PER_UNIT = 100;

export const ACTIVE_STATES = new Set(['process', 'rework', 'changeover', 'breakdown']);

export const STATE_LABELS = {
  process: 'Processing',
  rework: 'Rework',
  changeover: 'Changeover',
  breakdown: 'Breakdown',
  blocked: 'Blocked',
  starved: 'Starved',
  idle: 'Idle',
};

/**
 * Scene items from a saved line: machines and buffers centred around the origin (x along the
 * flow, z across), and conveyors along the edges. Node coordinates are the designer's top-left
 * corners of 160 × 80 px cards.
 */
export function sceneLayout(line) {
  const nodes = line?.layout?.nodes ?? [];
  if (nodes.length === 0) return { machines: [], buffers: [], conveyors: [], size: [4, 2] };
  const cx = (n) => (n.x + 80) / PX_PER_UNIT;
  const cz = (n) => (n.y + 40) / PX_PER_UNIT;
  const xs = nodes.map(cx);
  const zs = nodes.map(cz);
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const midZ = (Math.min(...zs) + Math.max(...zs)) / 2;
  const pos = new Map(nodes.map((n) => [n.id, [cx(n) - midX, 0, cz(n) - midZ]]));
  const machines = (line.machines ?? [])
    .filter((m) => pos.has(m.id))
    .map((m) => ({ id: m.id, code: m.code, name: m.name, type: m.type, position: pos.get(m.id) }));
  const buffers = (line.buffers ?? [])
    .filter((b) => pos.has(b.id))
    .map((b) => ({ id: b.id, name: b.name, capacity: b.capacity, position: pos.get(b.id) }));
  const conveyors = (line.layout?.edges ?? [])
    .filter((e) => pos.has(e.from) && pos.has(e.to))
    .map((e) => ({ id: e.id, from: pos.get(e.from), to: pos.get(e.to) }));
  const size = [Math.max(...xs) - Math.min(...xs) + 3, Math.max(...zs) - Math.min(...zs) + 3];
  return { machines, buffers, conveyors, size };
}

/** Index of the frame at simulated second t. */
export const frameIndex = (playback, t) => {
  const n = playback?.machines?.[0]?.states.length ?? 0;
  if (!n) return -1;
  return Math.max(0, Math.min(n - 1, Math.floor((t ?? 0) / (playback.bucketSec || 60))));
};

/**
 * State, queue and output of every machine at simulated second t, plus the units the line has
 * passed so far. Without a playback, every machine is idle.
 */
export function frameAt(playback, t) {
  const i = frameIndex(playback, t);
  const machines = new Map();
  let produced = 0;
  const last = playback?.machines?.at(-1);
  for (const m of playback?.machines ?? []) {
    machines.set(m.id, {
      state: i >= 0 ? m.states[i] : 'idle',
      queue: i >= 0 ? m.queues[i] : 0,
      output: i >= 0 ? m.output[i] : 0,
    });
  }
  if (last && i >= 0) for (let k = 0; k <= i; k++) produced += last.output[k] ?? 0;
  return { index: i, machines, produced };
}

/** Incidents within the last `windowSec` before t, newest first. */
export function recentEvents(events, t, windowSec = 3600, limit = 8) {
  if (!events?.length || t === null || t === undefined) return [];
  const out = [];
  for (let k = events.length - 1; k >= 0 && out.length < limit; k--) {
    const e = events[k];
    if (e.t > t) continue;
    if (e.t < t - windowSec) break;
    out.push(e);
  }
  return out;
}
