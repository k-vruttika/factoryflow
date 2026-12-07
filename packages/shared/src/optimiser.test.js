import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOptimiserJobSchema, optimiserWorkload } from './index.js';

const SCENARIO = 'a'.repeat(24);

test('an optimisation request gets the defaults; money is whole paise', () => {
  const r = createOptimiserJobSchema.parse({ scenarioId: SCENARIO });
  assert.deepEqual(
    [r.population, r.generations, r.replications, r.shiftMinutes, r.maxSpeedUpPct, r.maxBuffer],
    [16, 12, 2, 480, 30, 120],
  );
  assert.equal(r.speedCostPaise, 50_000);
  assert.equal(r.bufferCostPaise, 100);
  assert.equal(r.unitPricePaise, undefined);
  assert.equal(
    createOptimiserJobSchema.safeParse({ scenarioId: SCENARIO, unitPricePaise: 45.5 }).success,
    false,
  );
  assert.equal(
    createOptimiserJobSchema.safeParse({ scenarioId: SCENARIO, unitPricePaise: 0 }).success,
    false,
  );
});

test('limits: search size, and something must be allowed to change', () => {
  const bad = (over) =>
    createOptimiserJobSchema.safeParse({ scenarioId: SCENARIO, ...over }).success;
  assert.equal(bad({ population: 3 }), false);
  assert.equal(bad({ generations: 41 }), false);
  assert.equal(bad({ replications: 6 }), false);
  assert.equal(bad({ machineIds: [] }), false);
  const nothing = createOptimiserJobSchema.safeParse({
    scenarioId: SCENARIO,
    maxSpeedUpPct: 0,
    maxBuffer: 1,
  });
  assert.equal(nothing.error.issues[0].path[0], 'maxSpeedUpPct');
  assert.equal(bad({ unknown: 1 }), false);
});

test('the workload counts every candidate replication plus the re-check', () => {
  assert.equal(optimiserWorkload({ population: 16, generations: 12, replications: 2 }), 404);
});
