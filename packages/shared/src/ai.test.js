import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFix,
  describeChange,
  fieldsForCause,
  resolveFix,
  scenarioConfigSchema,
} from './index.js';

const id = (n) => n.toString(16).padStart(24, '0');
const station = (n, over = {}) => ({
  id: id(n),
  code: `M0${n}`,
  name: `Machine ${n}`,
  type: 'filler',
  speed: 40,
  cycleTime: { kind: 'fixed', value: 1.5 },
  mtbfMin: 600,
  mttrMin: 20,
  changeover: { sameTypeMin: 5, crossTypeMin: 20 },
  rejectRate: 0.02,
  bufferCapacity: 2,
  bufferName: null,
  ...over,
});
const config = {
  line: { id: id(99), name: 'L', version: 1 },
  stations: [station(1), station(2)],
  arrival: { kind: 'saturated' },
  batches: [],
  rework: [],
  breakdowns: true,
  warmupMin: 0,
};

test('fields follow the cause; buffers fit every cause', () => {
  assert.deepEqual(fieldsForCause('breakdown'), ['mtbfMin', 'mttrMin', 'bufferCapacity']);
  assert.deepEqual(fieldsForCause('process'), ['speed', 'bufferCapacity']);
});

test('resolveFix keeps improving, realistic, cause-matched changes', () => {
  const ok = resolveFix(config, 'breakdown', [
    { machineCode: 'm02', field: 'mtbfMin', to: 1200 },
    { machineCode: 'M02', field: 'mttrMin', to: 10 },
  ]);
  assert.deepEqual(ok.issues, []);
  assert.deepEqual(ok.changes[0], {
    machineId: id(2),
    machineCode: 'M02',
    machineName: 'Machine 2',
    field: 'mtbfMin',
    from: 600,
    to: 1200,
  });
  assert.equal(describeChange(ok.changes[1]), 'M02 Machine 2 · MTTR: 20 min → 10 min');
  const fixed = applyFix(config, ok.changes);
  assert.equal(fixed.stations[1].mtbfMin, 1200);
  assert.equal(fixed.stations[0].mtbfMin, 600);
  assert.ok(scenarioConfigSchema.safeParse(fixed).success);

  const bad = (cause, change) => resolveFix(config, cause, [change]).issues[0];
  assert.match(
    bad('breakdown', { machineCode: 'M01', field: 'speed', to: 50 }),
    /does not address/,
  );
  assert.match(
    bad('process', { machineCode: 'M01', field: 'speed', to: 30 }),
    /not an improvement/,
  );
  assert.match(bad('process', { machineCode: 'M01', field: 'speed', to: 61 }), /not realistic/);
  assert.match(bad('process', { machineCode: 'M09', field: 'speed', to: 50 }), /Unknown machine/);
  assert.match(bad('rework', { machineCode: 'M01', field: 'name', to: 1 }), /cannot be changed/);
  assert.match(resolveFix(config, 'process', []).issues[0], /changes nothing/);
});
