import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SIM_DEFAULTS,
  createSimulationSchema,
  cycleTimeSchema,
  defaultMachine,
  diffScenarioConfigs,
  lineToScenarioConfig,
  meanCycleSeconds,
  scenarioConfigSchema,
} from './index.js';

const id = (n) => n.toString(16).padStart(24, '0');

/** Rinser -> Filler -> buffer(60) -> Labeller -> QC -> Packer, laid out left to right. */
function lineA() {
  const types = [
    ['M01', 'rinser'],
    ['M02', 'filler'],
    ['M03', 'labeller'],
    ['M04', 'qcInspection'],
    ['M05', 'packer'],
  ];
  const machines = types.map(([code, type], i) => ({
    id: id(i + 1),
    ...defaultMachine(type, { code }),
  }));
  const bufferId = id(50);
  const order = [id(1), id(2), bufferId, id(3), id(4), id(5)];
  return {
    id: id(99),
    name: 'Line A',
    version: 4,
    machines,
    buffers: [{ id: bufferId, name: 'Accumulation table', capacity: 60 }],
    layout: {
      nodes: order.map((nid, i) => ({
        id: nid,
        kind: nid === bufferId ? 'buffer' : 'machine',
        x: 40 + i * 200,
        y: 120,
      })),
      edges: order.slice(1).map((to, i) => ({ id: id(200 + i), from: order[i], to })),
    },
  };
}

test('lognormal is a cycle-time distribution', () => {
  const ct = cycleTimeSchema.parse({ kind: 'lognormal', mean: 1.2, sd: 0.2 });
  assert.equal(meanCycleSeconds(ct), 1.2);
});

test('lineToScenarioConfig snapshots machines in flow order with buffers and rework', () => {
  const { config, error } = lineToScenarioConfig(lineA());
  assert.equal(error, undefined);
  assert.deepEqual(
    config.stations.map((s) => [s.code, s.bufferCapacity, s.bufferName]),
    [
      ['M01', SIM_DEFAULTS.linkBuffer, null],
      ['M02', SIM_DEFAULTS.linkBuffer, null],
      ['M03', 60, 'Accumulation table'],
      ['M04', SIM_DEFAULTS.linkBuffer, null],
      ['M05', SIM_DEFAULTS.linkBuffer, null],
    ],
  );
  assert.deepEqual(config.rework, [{ fromId: id(4), toId: id(3), maxAttempts: 1 }]);
  assert.deepEqual(config.line, { id: id(99), name: 'Line A', version: 4 });
  assert.doesNotThrow(() => scenarioConfigSchema.parse(config));
});

test('lineToScenarioConfig refuses a line in pieces or without machines', () => {
  const line = lineA();
  line.layout.edges = line.layout.edges.filter((e) => e.from !== id(4)); // cut QC -> Packer
  assert.match(lineToScenarioConfig(line).error, /one flow/);
  assert.match(
    lineToScenarioConfig({ ...line, machines: [], buffers: [], layout: { nodes: [], edges: [] } })
      .error,
    /no machines/,
  );
});

test('scenario config rules: rework goes back upstream, ids unique', () => {
  const { config } = lineToScenarioConfig(lineA());
  const forward = { ...config, rework: [{ fromId: id(3), toId: id(4), maxAttempts: 1 }] };
  const res = scenarioConfigSchema.safeParse(forward);
  assert.equal(res.success, false);
  assert.match(res.error.issues[0].message, /earlier machine/);
  const dup = { ...config, stations: [config.stations[0], config.stations[0]] };
  assert.equal(scenarioConfigSchema.safeParse(dup).success, false);
  const zeroBuffer = structuredClone(config);
  zeroBuffer.stations[0].bufferCapacity = 0;
  assert.equal(scenarioConfigSchema.safeParse(zeroBuffer).success, false);
});

test('diffScenarioConfigs lists readable changes', () => {
  const { config: a } = lineToScenarioConfig(lineA());
  const b = structuredClone(a);
  b.stations[1].speed = 65;
  b.stations[2].bufferCapacity = 80;
  b.batches = [{ productId: null, name: 'Mango', productType: 'liquid', quantity: 500 }];
  assert.deepEqual(diffScenarioConfigs(a, a), []);
  assert.deepEqual(
    diffScenarioConfigs(a, b).map((r) => [r.label, r.before, r.after]),
    [
      ['M02 Filler · speed', '50/min', '65/min'],
      ['M03 Labeller · buffer', '60 units', '80 units'],
      ['Batches', 'one product, unlimited', 'Mango × 500'],
    ],
  );
});

test('createSimulationSchema defaults and limits', () => {
  const v = createSimulationSchema.parse({ scenarioId: id(1) });
  assert.equal(v.replications, 10);
  assert.equal(v.shiftMinutes, 480);
  assert.equal(v.seed, undefined);
  for (const bad of [
    { replications: 0 },
    { replications: 101 },
    { shiftMinutes: 10 },
    { seed: -1 },
    { seed: 2 ** 32 },
    { seed: 1.5 },
    { idempotencyKey: 'short' },
  ]) {
    assert.equal(createSimulationSchema.safeParse({ scenarioId: id(1), ...bad }).success, false);
  }
});
