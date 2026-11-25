// Pure reducer for the Line Designer with undo/redo history. Ids and positions come in the
// actions, so the reducer is deterministic and easy to test.

export const HISTORY_LIMIT = 100;

export const initialDesignerState = { present: null, past: [], future: [], coalesce: null };

/** True when walking `next` pointers from `start` reaches `target`. */
function reaches(edges, start, target) {
  const next = new Map(edges.map((e) => [e.from, e.to]));
  const seen = new Set();
  let cur = start;
  while (cur && !seen.has(cur)) {
    if (cur === target) return true;
    seen.add(cur);
    cur = next.get(cur);
  }
  return false;
}

const withLayout = (doc, layout) => ({ ...doc, layout: { ...doc.layout, ...layout } });

/** Apply one edit to a design. Returns the same object when nothing changed. */
function edit(doc, action) {
  const { nodes, edges } = doc.layout;
  switch (action.type) {
    case 'addNode': {
      const { node, machine, buffer } = action;
      if (nodes.some((n) => n.id === node.id)) return doc;
      return {
        ...withLayout(doc, { nodes: [...nodes, node] }),
        machines: machine ? [...doc.machines, machine] : doc.machines,
        buffers: buffer ? [...doc.buffers, buffer] : doc.buffers,
      };
    }
    case 'moveNode': {
      const node = nodes.find((n) => n.id === action.id);
      if (!node || (node.x === action.x && node.y === action.y)) return doc;
      return withLayout(doc, {
        nodes: nodes.map((n) => (n.id === action.id ? { ...n, x: action.x, y: action.y } : n)),
      });
    }
    case 'removeNode': {
      const { id, bridgeId } = action;
      if (!nodes.some((n) => n.id === id)) return doc;
      const into = edges.find((e) => e.to === id);
      const outOf = edges.find((e) => e.from === id);
      const kept = edges.filter((e) => e.from !== id && e.to !== id);
      // Keep the flow continuous: the previous step now feeds the next one.
      if (into && outOf && bridgeId) kept.push({ id: bridgeId, from: into.from, to: outOf.to });
      return {
        ...withLayout(doc, { nodes: nodes.filter((n) => n.id !== id), edges: kept }),
        machines: doc.machines.filter((m) => m.id !== id),
        buffers: doc.buffers.filter((b) => b.id !== id),
      };
    }
    case 'connect': {
      const { id, from, to } = action;
      if (from === to || !nodes.some((n) => n.id === from) || !nodes.some((n) => n.id === to)) {
        return doc;
      }
      if (edges.some((e) => e.from === from && e.to === to)) return doc;
      // A step feeds one next step and is fed by one: connecting replaces both old links.
      const kept = edges.filter((e) => e.from !== from && e.to !== to);
      if (reaches(kept, to, from)) return doc; // would make a loop
      return withLayout(doc, { edges: [...kept, { id, from, to }] });
    }
    case 'disconnect': {
      if (!edges.some((e) => e.id === action.id)) return doc;
      return withLayout(doc, { edges: edges.filter((e) => e.id !== action.id) });
    }
    case 'disconnectFrom': {
      if (!edges.some((e) => e.from === action.from)) return doc;
      return withLayout(doc, { edges: edges.filter((e) => e.from !== action.from) });
    }
    case 'autoConnect': {
      // Chain every node left to right (then top to bottom). Ids come with the action.
      const ordered = [...nodes].sort((a, b) => a.x - b.x || a.y - b.y);
      const next = ordered.slice(1).map((n, i) => {
        const from = ordered[i].id;
        const existing = edges.find((e) => e.from === from && e.to === n.id);
        return existing ?? { id: action.ids[i], from, to: n.id };
      });
      if (JSON.stringify(next) === JSON.stringify(edges)) return doc;
      return withLayout(doc, { edges: next });
    }
    case 'updateMachine': {
      const target = doc.machines.find((m) => m.id === action.id);
      if (!target) return doc;
      return {
        ...doc,
        machines: doc.machines.map((m) => (m.id === action.id ? { ...m, ...action.patch } : m)),
      };
    }
    case 'updateBuffer': {
      if (!doc.buffers.some((b) => b.id === action.id)) return doc;
      return {
        ...doc,
        buffers: doc.buffers.map((b) => (b.id === action.id ? { ...b, ...action.patch } : b)),
      };
    }
    case 'updateLine':
      return { ...doc, ...action.patch };
    default:
      return doc;
  }
}

/**
 * History wrapper. `load` replaces the design and clears history. Edits push the previous
 * design onto `past` and clear `future`. Edits carrying the same `coalesce` key in a row
 * (typing into one field) share a single undo step.
 */
export function designerReducer(state, action) {
  switch (action.type) {
    case 'load':
      return { present: action.doc, past: [], future: [], coalesce: null };
    case 'undo': {
      if (state.past.length === 0) return state;
      return {
        present: state.past.at(-1),
        past: state.past.slice(0, -1),
        future: [state.present, ...state.future],
        coalesce: null,
      };
    }
    case 'redo': {
      if (state.future.length === 0) return state;
      return {
        present: state.future[0],
        past: [...state.past, state.present],
        future: state.future.slice(1),
        coalesce: null,
      };
    }
    default: {
      if (!state.present) return state;
      const next = edit(state.present, action);
      if (next === state.present) return state;
      const key = action.coalesce ?? null;
      if (key && key === state.coalesce && state.past.length > 0) {
        return { ...state, present: next, future: [] };
      }
      return {
        present: next,
        past: [...state.past, state.present].slice(-HISTORY_LIMIT),
        future: [],
        coalesce: key,
      };
    }
  }
}

export const canUndo = (state) => state.past.length > 0;
export const canRedo = (state) => state.future.length > 0;
