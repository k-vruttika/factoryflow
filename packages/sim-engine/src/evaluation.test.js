import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runEvaluation } from './evaluation.js';

// A few seeds keep npm run check fast; npm run eval runs the full set.
test('injected disruptions are detected and attributed; the utilisation method misses transients', () => {
  const ev = runEvaluation({ seeds: [1, 2, 3, 4], sweepRates: [0.1, 0.6], sweepSeeds: [1, 2] });
  const { detection, attribution } = ev.scores;
  assert.equal(ev.scores.runs, 20);
  assert.ok(detection.overall.ours >= 0.9, `detection ${detection.overall.ours}`);
  assert.ok(detection.byScenario.breakdown.utilisation < detection.byScenario.breakdown.ours);
  assert.ok(attribution.ours.accuracy >= 0.9, `attribution ${attribution.ours.accuracy}`);
  assert.ok(attribution.ours.accuracy > attribution.baseline.accuracy);
  for (const cause of ['breakdown', 'changeover']) {
    assert.equal(attribution.ours.perCause[cause].recall, 1, cause);
  }
  // Rework is seen once it dominates, not at a low reject rate.
  assert.equal(ev.reworkSweep[1].recall, 1);
  assert.ok(ev.reworkSweep[0].recall < 0.5);
});
