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
    .map((m) => ({
      id: m.id,
      code: m.code,
      name: m.name,
      type: m.type,
      speed: m.speed ?? null,
      rejectRate: m.rejectRate ?? 0,
      position: pos.get(m.id),
    }));
  const buffers = (line.buffers ?? [])
    .filter((b) => pos.has(b.id))
    .map((b) => ({ id: b.id, name: b.name, capacity: b.capacity, position: pos.get(b.id) }));
  // Each conveyor also knows the machines it joins (through a buffer when there is one), so
  // the scene can run it while the machine before it works and jam it when the next one stops.
  const machineIds = new Set(machines.map((m) => m.id));
  const edges = line.layout?.edges ?? [];
  const upMachine = (id) => {
    let node = id;
    for (let k = 0; k < 4 && node && !machineIds.has(node); k++)
      node = edges.find((e) => e.to === node)?.from;
    return machineIds.has(node) ? node : null;
  };
  const downMachine = (id) => {
    let node = id;
    for (let k = 0; k < 4 && node && !machineIds.has(node); k++)
      node = edges.find((e) => e.from === node)?.to;
    return machineIds.has(node) ? node : null;
  };
  const conveyors = edges
    .filter((e) => pos.has(e.from) && pos.has(e.to))
    .map((e) => ({
      id: e.id,
      from: pos.get(e.from),
      to: pos.get(e.to),
      upId: upMachine(e.from),
      downId: downMachine(e.to),
    }));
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

const SOLID_MACHINES = new Set(['feeder', 'former', 'oven', 'cooler', 'wrapper', 'cartoner']);
const POWDER_MACHINES = new Set(['sifter', 'blender', 'augerFiller', 'checkweigher']);

/**
 * What a line makes, for the shape of its units: the run's product type when the flow has it,
 * else read from the machines (an oven or former makes solids, a sifter or blender powders),
 * else liquid.
 */
export function productTypeOf(line, flow) {
  const fromFlow = flow?.products?.find((p) => p.productType)?.productType;
  if (fromFlow) return fromFlow;
  const types = (line?.machines ?? []).map((m) => m.type);
  if (types.some((t) => POWDER_MACHINES.has(t))) return 'powder';
  if (types.some((t) => SOLID_MACHINES.has(t))) return 'solid';
  return 'liquid';
}

/** Space between two lines on the factory floor (scene units). */
export const LINE_GAP = 3.2;

/**
 * Where each line sits on the factory floor: lines side by side across z, in the given order,
 * each centred on x. Returns [{ z, depth, width }] and the floor's total depth.
 */
export function plantPlacement(layouts) {
  const depths = layouts.map((l) => Math.max(1.5, l.size[1] - 1.5));
  const total = depths.reduce((a, d) => a + d, 0) + LINE_GAP * Math.max(0, layouts.length - 1);
  let z = -total / 2;
  const rows = layouts.map((l, i) => {
    const row = { z: z + depths[i] / 2, depth: depths[i], width: l.size[0] };
    z += depths[i] + LINE_GAP;
    return row;
  });
  return { rows, depth: total, width: Math.max(4, ...layouts.map((l) => l.size[0])) };
}

/**
 * The machines of a line in flow order, from its conveyors (through buffers): ids, first to
 * last. Machines not joined to the flow are left out.
 */
export function flowOrder(layout) {
  const next = new Map();
  const hasUp = new Set();
  for (const c of layout.conveyors) {
    if (!c.upId || !c.downId || c.upId === c.downId) continue;
    next.set(c.upId, c.downId);
    hasUp.add(c.downId);
  }
  const start = layout.machines.find((m) => next.has(m.id) && !hasUp.has(m.id))?.id;
  if (!start) return layout.machines.length === 1 ? [layout.machines[0].id] : [];
  const order = [start];
  while (next.has(order.at(-1)) && order.length <= layout.machines.length) {
    const n = next.get(order.at(-1));
    if (order.includes(n)) break;
    order.push(n);
  }
  return order;
}

/** What each machine type does to the product, per product type (shown in 3D). */
export const PRODUCT_STEPS = {
  liquid: {
    rinser: 'clean',
    filler: 'filled',
    capper: 'capped',
    sealer: 'capped',
    labeller: 'labelled',
    qcInspection: 'checked',
    checkweigher: 'checked',
    packer: 'cased',
    casePacker: 'cased',
    cartoner: 'cased',
  },
  solid: {
    feeder: 'dough',
    former: 'shaped',
    oven: 'baked',
    cooler: 'cooled',
    qcInspection: 'checked',
    checkweigher: 'checked',
    wrapper: 'wrapped',
    cartoner: 'cased',
    packer: 'cased',
    casePacker: 'cased',
  },
  powder: {
    sifter: 'sifted',
    blender: 'blended',
    augerFiller: 'filled',
    filler: 'filled',
    sealer: 'sealed',
    checkweigher: 'checked',
    qcInspection: 'checked',
    labeller: 'labelled',
    casePacker: 'cased',
    packer: 'cased',
    cartoner: 'cased',
  },
};

/**
 * The product's features after each machine of the flow: looks[0] = raw (before the first
 * machine), looks[k + 1] = after machine k. Each look is a Set of features.
 */
export function productLooks(machineTypes, productType) {
  const steps = PRODUCT_STEPS[productType] ?? PRODUCT_STEPS.liquid;
  const looks = [new Set()];
  for (const type of machineTypes) {
    const next = new Set(looks.at(-1));
    if (steps[type]) next.add(steps[type]);
    looks.push(next);
  }
  return looks;
}
