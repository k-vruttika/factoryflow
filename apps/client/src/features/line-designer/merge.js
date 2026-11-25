import { nextMachineCode } from '@factoryflow/shared';

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const byId = (items) => new Map(items.map((item) => [item.id, item]));

/**
 * Three-way merge of one collection keyed by id. For each item: if only one side changed it
 * (including adding or deleting), that side wins; if both changed it, mine wins (a deletion
 * on my side loses to their edit, so their work is not thrown away).
 */
function mergeItems(base, mine, theirs, stats) {
  const b = byId(base);
  const m = byId(mine);
  const t = byId(theirs);
  // Their order first, then items only I have, so the result reads like their version + mine.
  const ids = [...new Set([...t.keys(), ...m.keys(), ...b.keys()])];
  const out = [];
  const mineWon = new Set();
  for (const id of ids) {
    const [bi, mi, ti] = [b.get(id), m.get(id), t.get(id)];
    let pick;
    if (same(mi, bi)) pick = ti;
    else if (same(ti, bi) || same(mi, ti)) {
      pick = mi;
      if (mi) mineWon.add(id);
    } else {
      stats.overlaps += 1;
      pick = mi ?? ti;
      if (mi) mineWon.add(id);
    }
    if (pick) out.push(pick);
  }
  return { items: out, mineWon };
}

/**
 * Merge my unsaved edits (mine, made on top of `base`) into the version someone else saved
 * (theirs). Returns { doc, overlaps, notes }. The result is repaired so it is a valid design:
 * nodes and machines/buffers match up, connections keep one-in/one-out with no loops (my
 * connections are kept first), and machine codes stay unique (my new machines are renumbered).
 */
export function mergeDesigns(base, mine, theirs) {
  const stats = { overlaps: 0 };
  const notes = [];
  const scalar = (key) => {
    if (same(mine[key], base[key])) return theirs[key];
    if (!same(theirs[key], base[key]) && !same(theirs[key], mine[key])) stats.overlaps += 1;
    return mine[key];
  };

  const machines = mergeItems(base.machines, mine.machines, theirs.machines, stats);
  const buffers = mergeItems(base.buffers, mine.buffers, theirs.buffers, stats);
  const nodes = mergeItems(base.layout.nodes, mine.layout.nodes, theirs.layout.nodes, stats);
  const edges = mergeItems(base.layout.edges, mine.layout.edges, theirs.layout.edges, stats);

  // Nodes and their definitions must exist together.
  const machineIds = new Set(machines.items.map((x) => x.id));
  const bufferIds = new Set(buffers.items.map((x) => x.id));
  let nodeList = nodes.items.filter((n) =>
    n.kind === 'machine' ? machineIds.has(n.id) : bufferIds.has(n.id),
  );
  const onCanvas = new Set(nodeList.map((n) => n.id));
  const machineList = machines.items.filter((x) => onCanvas.has(x.id));
  const bufferList = buffers.items.filter((x) => onCanvas.has(x.id));
  nodeList = nodeList.filter(
    (n) => machineList.some((x) => x.id === n.id) || bufferList.some((x) => x.id === n.id),
  );
  const present = new Set(nodeList.map((n) => n.id));

  // Connections: mine first, then theirs; drop any that break one-in/one-out or make a loop.
  const ordered = [
    ...edges.items.filter((e) => edges.mineWon.has(e.id)),
    ...edges.items.filter((e) => !edges.mineWon.has(e.id)),
  ];
  const kept = [];
  const out = new Map();
  const inc = new Set();
  const loops = (from, to) => {
    let cur = to;
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      if (cur === from) return true;
      seen.add(cur);
      cur = out.get(cur);
    }
    return false;
  };
  let dropped = 0;
  for (const e of ordered) {
    if (!present.has(e.from) || !present.has(e.to) || e.from === e.to) continue;
    if (out.has(e.from) || inc.has(e.to) || loops(e.from, e.to)) {
      dropped += 1;
      continue;
    }
    out.set(e.from, e.to);
    inc.add(e.to);
    kept.push(e);
  }
  if (dropped) notes.push(`${dropped} connection(s) clashed and were dropped; check the flow.`);

  // Unique codes: when two machines share a code, renumber the one that came from my side.
  const theirIds = new Set(theirs.machines.map((x) => x.id));
  const finalMachines = machineList.map((x) => ({ ...x }));
  const recoded = [];
  for (const m of finalMachines) {
    const clash = finalMachines.some((o) => o !== m && o.code === m.code);
    if (clash && (!theirIds.has(m.id) || machines.mineWon.has(m.id))) {
      const old = m.code;
      m.code = nextMachineCode(finalMachines.filter((o) => o !== m));
      recoded.push(`${old} → ${m.code}`);
    }
  }
  if (recoded.length)
    notes.push(`Renumbered your machine(s) to avoid duplicates: ${recoded.join(', ')}.`);
  if (stats.overlaps) {
    notes.push(`${stats.overlaps} item(s) were changed on both sides; your version was kept.`);
  }

  // Keep their order for edges too, so a merge with nothing of mine is exactly theirs.
  const edgeOrder = byId(theirs.layout.edges);
  kept.sort((a, b) => (edgeOrder.has(b.id) ? 1 : 0) - (edgeOrder.has(a.id) ? 1 : 0));

  return {
    doc: {
      name: scalar('name'),
      description: scalar('description'),
      layout: { nodes: nodeList, edges: kept },
      buffers: bufferList,
      machines: finalMachines,
    },
    overlaps: stats.overlaps,
    notes,
  };
}
