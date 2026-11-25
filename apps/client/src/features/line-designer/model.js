import { defaultMachine, nextMachineCode } from '@factoryflow/shared';

/** Canvas geometry, in px. Positions are stored in these units. */
export const GRID = 20;
export const NODE_SIZE = Object.freeze({
  machine: { w: 160, h: 80 },
  buffer: { w: 120, h: 80 }, // same height as machines, so arrows run straight
});
export const MIN_CANVAS = Object.freeze({ w: 1600, h: 800 });

export const snap = (v) => Math.max(0, Math.round(v / GRID) * GRID);

/** 24 hex characters, like a MongoDB ObjectId, so new machines have their final id at once. */
export function newId() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The editable design from a line as the API returns it. */
export function toDoc(line) {
  return {
    name: line.name,
    description: line.description ?? '',
    layout: {
      nodes: line.layout.nodes.map(({ id, kind, x, y }) => ({ id, kind, x, y })),
      edges: line.layout.edges.map(({ id, from, to }) => ({ id, from, to })),
    },
    buffers: line.buffers.map(({ id, name, capacity }) => ({ id, name, capacity })),
    machines: line.machines.map(
      ({ id, code, name, type, speed, cycleTime, mtbfMin, mttrMin, changeover, rejectRate }) => ({
        id,
        code,
        name,
        type,
        speed,
        cycleTime: { ...cycleTime },
        mtbfMin,
        mttrMin,
        changeover: { ...changeover },
        rejectRate,
      }),
    ),
  };
}

export const sameDoc = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** A new machine node of `type`, with the next free code. Returns { node, machine }. */
export function makeMachine(doc, type, { x, y, id = newId() }) {
  const machine = { id, ...defaultMachine(type, { code: nextMachineCode(doc.machines) }) };
  return { node: { id, kind: 'machine', x: snap(x), y: snap(y) }, machine };
}

export function makeBuffer(doc, { x, y, id = newId() }) {
  const buffer = { id, name: `Buffer ${doc.buffers.length + 1}`, capacity: 50 };
  return { node: { id, kind: 'buffer', x: snap(x), y: snap(y) }, buffer };
}

/** A free spot right of everything, on the same row as the right-most node. */
export function nextSpot(doc) {
  const { nodes } = doc.layout;
  if (nodes.length === 0) return { x: 40, y: 120 };
  const right = nodes.reduce((a, b) => (b.x > a.x ? b : a));
  return { x: right.x + 200, y: right.y };
}

/** Label for a node: machine code + name, or buffer name. */
export function nodeLabel(doc, id) {
  const m = doc.machines.find((x) => x.id === id);
  if (m) return `${m.code} ${m.name}`;
  return doc.buffers.find((b) => b.id === id)?.name ?? 'node';
}
