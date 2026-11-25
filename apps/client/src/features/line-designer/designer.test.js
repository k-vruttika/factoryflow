import { describe, expect, test } from 'vitest';
import { defaultMachine, lineDesignSchema } from '@factoryflow/shared';
import {
  HISTORY_LIMIT,
  canRedo,
  canUndo,
  designerReducer,
  initialDesignerState,
} from './designerReducer.js';
import { mergeDesigns } from './merge.js';
import { makeBuffer, makeMachine, snap, toDoc } from './model.js';

const id = (n) => n.toString(16).padStart(24, '0');
const empty = () => ({
  name: 'Line',
  description: '',
  layout: { nodes: [], edges: [] },
  buffers: [],
  machines: [],
});
const run = (state, ...actions) => actions.reduce(designerReducer, state);
const loaded = (doc = empty()) => designerReducer(initialDesignerState, { type: 'load', doc });

/** Add machines 1..n at x = 40, 240, 440 ... */
function withMachines(n, state = loaded()) {
  let s = state;
  for (let i = 1; i <= n; i++) {
    const { node, machine } = makeMachine(s.present, 'filler', {
      x: 40 + (i - 1) * 200,
      y: 120,
      id: id(i),
    });
    s = designerReducer(s, { type: 'addNode', node, machine });
  }
  return s;
}

describe('designer reducer: edits', () => {
  test('adding machines assigns M01, M02 ... and snaps to the grid', () => {
    const s = withMachines(2);
    expect(s.present.machines.map((m) => m.code)).toEqual(['M01', 'M02']);
    const { node } = makeMachine(s.present, 'packer', { x: 133, y: 71 });
    expect([node.x, node.y]).toEqual([snap(133), snap(71)]);
    expect(snap(133)).toBe(140);
  });

  test('connect replaces the old link of either end and refuses loops and self-links', () => {
    let s = withMachines(3);
    s = run(s, { type: 'connect', id: id(100), from: id(1), to: id(2) });
    s = run(s, { type: 'connect', id: id(101), from: id(1), to: id(3) }); // re-route M01
    expect(s.present.layout.edges).toEqual([{ id: id(101), from: id(1), to: id(3) }]);
    s = run(s, { type: 'connect', id: id(102), from: id(3), to: id(2) });
    const before = s;
    s = run(s, { type: 'connect', id: id(103), from: id(2), to: id(1) }); // 1->3->2->1 loop
    expect(s).toBe(before);
    expect(run(s, { type: 'connect', id: id(104), from: id(2), to: id(2) })).toBe(s);
    expect(lineDesignSchema.safeParse(s.present).success).toBe(true);
  });

  test('removing a middle node bridges its neighbours', () => {
    let s = withMachines(3);
    s = run(
      s,
      { type: 'autoConnect', ids: [id(100), id(101)] },
      { type: 'removeNode', id: id(2), bridgeId: id(200) },
    );
    expect(s.present.machines.map((m) => m.id)).toEqual([id(1), id(3)]);
    expect(s.present.layout.edges).toEqual([{ id: id(200), from: id(1), to: id(3) }]);
  });

  test('auto-connect chains nodes left to right', () => {
    let s = withMachines(3);
    s = run(s, { type: 'moveNode', id: id(1), x: 800, y: 120 });
    s = run(s, { type: 'autoConnect', ids: [id(100), id(101)] });
    expect(s.present.layout.edges.map((e) => [e.from, e.to])).toEqual([
      [id(2), id(3)],
      [id(3), id(1)],
    ]);
  });

  test('buffers are nodes too', () => {
    let s = loaded();
    const { node, buffer } = makeBuffer(s.present, { x: 0, y: 0, id: id(9) });
    s = run(
      s,
      { type: 'addNode', node, buffer },
      { type: 'updateBuffer', id: id(9), patch: { capacity: 80 } },
    );
    expect(s.present.buffers).toEqual([{ id: id(9), name: 'Buffer 1', capacity: 80 }]);
  });

  test('edits that change nothing return the same state (no empty undo steps)', () => {
    const s = withMachines(1);
    expect(run(s, { type: 'moveNode', id: id(1), x: 40, y: 120 })).toBe(s);
    expect(run(s, { type: 'updateMachine', id: id(99), patch: { speed: 1 } })).toBe(s);
    expect(run(s, { type: 'disconnect', id: id(5) })).toBe(s);
  });
});

describe('designer reducer: undo and redo', () => {
  test('undo and redo walk the history; a new edit clears redo', () => {
    let s = withMachines(2);
    s = run(s, { type: 'moveNode', id: id(1), x: 400, y: 400 });
    expect(canUndo(s)).toBe(true);
    s = run(s, { type: 'undo' });
    expect(s.present.layout.nodes[0]).toMatchObject({ x: 40, y: 120 });
    expect(canRedo(s)).toBe(true);
    s = run(s, { type: 'redo' });
    expect(s.present.layout.nodes[0]).toMatchObject({ x: 400, y: 400 });
    s = run(s, { type: 'undo' }, { type: 'updateLine', patch: { name: 'New' } });
    expect(canRedo(s)).toBe(false);
    // undo all the way back to the loaded design
    s = run(s, { type: 'undo' }, { type: 'undo' }, { type: 'undo' });
    expect(s.present).toEqual(empty());
    expect(canUndo(s)).toBe(false);
    expect(run(s, { type: 'undo' })).toBe(s);
  });

  test('typing into one field is one undo step', () => {
    let s = withMachines(1);
    for (const speed of [1, 12, 120]) {
      s = run(s, {
        type: 'updateMachine',
        id: id(1),
        patch: { speed },
        coalesce: `${id(1)}.speed`,
      });
    }
    expect(s.present.machines[0].speed).toBe(120);
    s = run(s, { type: 'undo' });
    expect(s.present.machines[0].speed).toBe(defaultMachine('filler').speed);
    // a different field starts a new step
    s = run(
      s,
      { type: 'updateMachine', id: id(1), patch: { speed: 5 }, coalesce: 'a' },
      { type: 'updateMachine', id: id(1), patch: { mtbfMin: 5 }, coalesce: 'b' },
      { type: 'undo' },
    );
    expect(s.present.machines[0]).toMatchObject({
      speed: 5,
      mtbfMin: defaultMachine('filler').mtbfMin,
    });
  });

  test('load resets history and history is capped', () => {
    let s = withMachines(1);
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) {
      s = run(s, { type: 'moveNode', id: id(1), x: (i + 1) * 20, y: 0 });
    }
    expect(s.past).toHaveLength(HISTORY_LIMIT);
    s = run(s, { type: 'load', doc: empty() });
    expect([canUndo(s), canRedo(s)]).toEqual([false, false]);
  });
});

describe('three-way merge', () => {
  const base = () => withMachines(3, loaded()).present;

  test('their and my non-overlapping changes both survive', () => {
    const b = base();
    const mine = structuredClone(b);
    mine.machines[0].speed = 99; // I edit M01
    mine.layout.nodes[1].x = 600; // and move M02
    const theirs = structuredClone(b);
    theirs.machines[2].name = 'Their packer'; // they rename M03
    theirs.description = 'theirs';
    const { doc, overlaps, notes } = mergeDesigns(b, mine, theirs);
    expect(doc.machines[0].speed).toBe(99);
    expect(doc.layout.nodes[1].x).toBe(600);
    expect(doc.machines[2].name).toBe('Their packer');
    expect(doc.description).toBe('theirs');
    expect(overlaps).toBe(0);
    expect(notes).toEqual([]);
  });

  test('both changed the same machine: mine wins and it is reported', () => {
    const b = base();
    const mine = structuredClone(b);
    mine.machines[0].speed = 1;
    const theirs = structuredClone(b);
    theirs.machines[0].speed = 2;
    const { doc, overlaps } = mergeDesigns(b, mine, theirs);
    expect(doc.machines[0].speed).toBe(1);
    expect(overlaps).toBe(1);
  });

  test('deletions and additions on each side; a clashing new code is renumbered', () => {
    const b = base();
    const mine = structuredClone(b);
    const theirs = structuredClone(b);
    // they delete M02 and add a machine (it gets the freed code M02); I add one I numbered M02
    theirs.machines.splice(1, 1);
    theirs.layout.nodes.splice(1, 1);
    const t = makeMachine(theirs, 'packer', { x: 800, y: 120, id: id(40) });
    theirs.machines.push(t.machine);
    theirs.layout.nodes.push(t.node);
    const m = makeMachine(mine, 'labeller', { x: 800, y: 300, id: id(41) });
    m.machine.code = 'M02';
    mine.machines.push(m.machine);
    mine.layout.nodes.push(m.node);

    const { doc, notes } = mergeDesigns(b, mine, theirs);
    expect(doc.machines.map((x) => x.id)).toEqual([id(1), id(3), id(40), id(41)]);
    expect(doc.machines.find((x) => x.id === id(40)).code).toBe('M02'); // theirs keeps its code
    expect(doc.machines.find((x) => x.id === id(41)).code).toBe('M04'); // mine: lowest free
    expect(notes.join(' ')).toMatch(/Renumbered/);
    expect(lineDesignSchema.safeParse(doc).success).toBe(true);
  });

  test('clashing connections keep mine and stay a valid flow', () => {
    const b = base();
    const mine = structuredClone(b);
    mine.layout.edges = [{ id: id(100), from: id(1), to: id(2) }];
    const theirs = structuredClone(b);
    theirs.layout.edges = [{ id: id(101), from: id(1), to: id(3) }];
    const { doc, notes } = mergeDesigns(b, mine, theirs);
    expect(doc.layout.edges).toEqual([{ id: id(100), from: id(1), to: id(2) }]);
    expect(notes[0]).toMatch(/connection/);
    expect(lineDesignSchema.safeParse(doc).success).toBe(true);
  });

  test('nothing of mine: the result is exactly theirs', () => {
    const b = base();
    const theirs = structuredClone(b);
    theirs.machines[0].mttrMin = 3;
    expect(mergeDesigns(b, structuredClone(b), theirs).doc).toEqual(theirs);
  });

  test('toDoc strips server-only fields', () => {
    const doc = toDoc({
      id: 'x',
      version: 3,
      name: 'L',
      description: '',
      layout: { nodes: [{ id: id(1), kind: 'machine', x: 0, y: 0 }], edges: [] },
      buffers: [],
      machines: [
        {
          id: id(1),
          lineId: 'l',
          plantId: 'p',
          createdAt: 'c',
          ...defaultMachine('rinser', { code: 'M01' }),
        },
      ],
    });
    expect(Object.keys(doc.machines[0])).not.toContain('lineId');
    expect(lineDesignSchema.safeParse(doc).success).toBe(true);
  });
});
