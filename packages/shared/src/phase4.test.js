import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createProductSchema,
  cycleTimeSchema,
  defaultMachine,
  designIssues,
  describeFill,
  formatCycleTime,
  formatInr,
  lineDesignSchema,
  meanCycleSeconds,
  nextMachineCode,
  orderFlow,
  paiseToRupees,
  parseCycleTime,
  rupeesToPaise,
  saveLineSchema,
  updateProductSchema,
} from './index.js';

const id = (n) => n.toString(16).padStart(24, '0');

test('rupees convert to integer paise without float errors', () => {
  assert.equal(rupeesToPaise('45'), 4500);
  assert.equal(rupeesToPaise('45.5'), 4550);
  assert.equal(rupeesToPaise('0.29'), 29); // 0.29 * 100 = 28.999... in floats
  assert.equal(rupeesToPaise('1,250.75'), 125075);
  for (const bad of ['', '-1', '1.234', 'abc', '1e3']) assert.ok(Number.isNaN(rupeesToPaise(bad)));
  assert.equal(paiseToRupees(4550), '45.50');
  assert.equal(paiseToRupees(5), '0.05');
  assert.equal(formatInr(12345678), '₹1,23,456.78');
});

test('cycle time distributions validate their parameters', () => {
  assert.equal(cycleTimeSchema.safeParse({ kind: 'fixed', value: 2 }).success, true);
  assert.equal(cycleTimeSchema.safeParse({ kind: 'normal', mean: 2, sd: 0.2 }).success, true);
  assert.equal(
    cycleTimeSchema.safeParse({ kind: 'triangular', min: 3, mode: 2, max: 4 }).success,
    false,
  );
  assert.equal(cycleTimeSchema.safeParse({ kind: 'uniform', min: 2, max: 2 }).success, false);
  assert.equal(cycleTimeSchema.safeParse({ kind: 'weibull', mean: 2 }).success, false);
  assert.equal(cycleTimeSchema.safeParse({ kind: 'fixed', value: 0 }).success, false);
  assert.equal(meanCycleSeconds({ kind: 'triangular', min: 1, mode: 2, max: 3 }), 2);
});

test('cycle time text round-trips for CSV', () => {
  const ct = { kind: 'normal', mean: 2.5, sd: 0.3 };
  assert.equal(formatCycleTime(ct), 'normal(2.5, 0.3)');
  assert.deepEqual(parseCycleTime('normal(2.5, 0.3)'), ct);
  assert.deepEqual(parseCycleTime(' 1.5 '), { kind: 'fixed', value: 1.5 });
  assert.equal(parseCycleTime('nonsense'), null);
  assert.deepEqual(parseCycleTime('normal(1)'), { kind: 'normal', arity: 1 });
});

test('next machine code fills the lowest gap', () => {
  assert.equal(nextMachineCode([]), 'M01');
  assert.equal(nextMachineCode([{ code: 'M01' }, { code: 'M03' }]), 'M02');
});

function design(n, { edges } = {}) {
  const machines = Array.from({ length: n }, (_, i) => ({
    id: id(i + 1),
    ...defaultMachine('filler', { code: `M0${i + 1}` }),
  }));
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: i * 200, y: 100 }));
  const chain = machines
    .slice(1)
    .map((m, i) => ({ id: id(100 + i), from: machines[i].id, to: m.id }));
  return {
    name: 'Line',
    description: '',
    layout: { nodes, edges: edges ?? chain },
    buffers: [],
    machines,
  };
}

test('a straight chain is a valid design', () => {
  assert.equal(lineDesignSchema.safeParse(design(4)).success, true);
  assert.equal(saveLineSchema.safeParse({ version: 1, ...design(4) }).success, true);
  assert.equal(saveLineSchema.safeParse(design(4)).success, false); // version required
});

test('branching, loops, dangling edges and duplicate codes are rejected', () => {
  const m = (i) => id(i);
  const messages = (d) => designIssues(d).map((i) => i.message);

  const branch = design(3, {
    edges: [
      { id: id(100), from: m(1), to: m(2) },
      { id: id(101), from: m(1), to: m(3) },
    ],
  });
  assert.ok(messages(branch).includes('A node can feed only one next step'));

  const loop = design(3, {
    edges: [
      { id: id(100), from: m(1), to: m(2) },
      { id: id(101), from: m(2), to: m(3) },
      { id: id(102), from: m(3), to: m(1) },
    ],
  });
  assert.ok(messages(loop).some((x) => x.includes('loop')));

  const dangling = design(2, { edges: [{ id: id(100), from: m(1), to: m(9) }] });
  assert.ok(messages(dangling).includes('Connection to a missing node'));

  const self = design(2, { edges: [{ id: id(100), from: m(1), to: m(1) }] });
  assert.ok(messages(self).includes('A node cannot connect to itself'));

  const dupCode = design(2);
  dupCode.machines[1].code = 'M01';
  assert.ok(messages(dupCode).includes('Duplicate code M01'));

  const orphan = design(2);
  orphan.layout.nodes.pop();
  assert.ok(messages(orphan).some((x) => x.includes('not on the canvas')));
});

test('orderFlow follows connections, chains left to right', () => {
  const d = design(3, { edges: [{ id: id(100), from: id(3), to: id(1) }] });
  // chain M03 -> M01 starts at x=400, M02 alone at x=200: M02 first, then M03, M01
  assert.deepEqual(orderFlow(d.layout), [id(2), id(3), id(1)]);
});

const liquid = {
  type: 'liquid',
  name: 'Mango Juice',
  sku: 'mj-500',
  container: 'pet-bottle',
  material: 'PET plastic',
  pricePaise: 4500,
  fill: { volumeMl: 500 },
  qcLimits: { fillMinMl: 495, fillMaxMl: 505, labelOffsetMaxMm: 2, barcodeRequired: true },
};

test('product schemas are discriminated by type', () => {
  const parsed = createProductSchema.parse(liquid);
  assert.equal(parsed.sku, 'MJ-500');
  assert.equal(parsed.description, '');
  assert.equal(describeFill(parsed), '500 ml');

  // a liquid cannot use a solid container, nor solid fill fields
  assert.equal(createProductSchema.safeParse({ ...liquid, container: 'box' }).success, false);
  assert.equal(
    createProductSchema.safeParse({ ...liquid, fill: { unitsPerPack: 4, targetWeightG: 100 } })
      .success,
    false,
  );
  // target outside QC limits
  const out = createProductSchema.safeParse({ ...liquid, fill: { volumeMl: 520 } });
  assert.equal(out.success, false);
  assert.deepEqual(out.error.issues[0].path, ['qcLimits', 'fillMaxMl']);
  // price in whole paise only
  assert.equal(createProductSchema.safeParse({ ...liquid, pricePaise: 45.5 }).success, false);
  // updates cannot move plants
  assert.equal(updateProductSchema.safeParse({ ...liquid, plantId: id(1) }).success, false);
  assert.equal(createProductSchema.safeParse({ ...liquid, type: 'gas' }).success, false);
});
