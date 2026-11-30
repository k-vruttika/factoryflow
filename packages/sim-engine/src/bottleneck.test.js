import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  MOCK_SCRIPT,
  detectBottlenecks,
  mockEvents,
  runReplications,
  simulate,
  traceFromTicks,
} from './index.js';

const at = (result, t) => result.intervals.find((iv) => t >= iv.start && t < iv.end);

const station = (id, overrides = {}) => ({
  id,
  code: id,
  name: id,
  speed: 60,
  cycleTime: { kind: 'fixed', value: 1 },
  mtbfMin: 1e6,
  mttrMin: 1,
  changeover: { sameTypeMin: 0, crossTypeMin: 0 },
  rejectRate: 0,
  bufferCapacity: 2,
  ...overrides,
});

describe('detectBottlenecks', () => {
  test('picks the machine with the longest current active period and records shifts', () => {
    const trace = {
      machines: [
        {
          id: 'A',
          periods: [
            { start: 0, end: 100, cause: 'process' },
            { start: 100, end: 160, cause: 'breakdown' },
          ],
        },
        { id: 'B', periods: [{ start: 120, end: 400, cause: 'process' }] },
      ],
    };
    const r = detectBottlenecks(trace, { end: 400 });
    // A's period [0,160) is longer until B's [120,400) exists; B's is longer, so B from 120.
    // A's hold is split where it broke down, so the breakdown keeps its own interval.
    assert.deepEqual(
      r.intervals.map((iv) => [iv.machineId, iv.start, iv.end, iv.cause]),
      [
        ['A', 0, 100, 'process'],
        ['A', 100, 120, 'breakdown'],
        ['B', 120, 400, 'process'],
      ],
    );
    assert.equal(r.shifts.length, 1);
    assert.deepEqual(
      { ...r.shifts[0], causes: undefined, evidence: undefined },
      {
        t: 120,
        fromId: 'A',
        toId: 'B',
        cause: 'process',
        causeShare: 1,
        causes: undefined,
        durationSec: 280,
        overlapSec: 40,
        evidence: undefined,
      },
    );
    assert.equal(r.primaryId, 'B');
    assert.equal(r.machines[1].share, 0.7);
    // The hold's causes add up over its intervals.
    assert.deepEqual(r.machines[0].causes, {
      process: 100,
      rework: 0,
      changeover: 0,
      breakdown: 20,
    });
    assert.deepEqual(r.intervals[1].causes, {
      process: 0,
      rework: 0,
      changeover: 0,
      breakdown: 20,
    });
  });

  test('marks idle time with no bottleneck and smooths very short intervals', () => {
    const trace = {
      machines: [
        {
          id: 'A',
          periods: [
            { start: 0, end: 50, cause: 'process' },
            { start: 60, end: 300, cause: 'process' },
          ],
        },
        { id: 'B', periods: [{ start: 40, end: 70, cause: 'changeover' }] },
      ],
    };
    const noisy = detectBottlenecks(trace, { end: 400 });
    assert.deepEqual(
      noisy.intervals.map((iv) => iv.machineId),
      ['A', 'B', 'A', null],
    );
    const smooth = detectBottlenecks(trace, { end: 400, minIntervalSec: 30 });
    assert.deepEqual(
      smooth.intervals.map((iv) => [iv.machineId, iv.start, iv.end]),
      [
        ['A', 0, 300],
        [null, 300, 400],
      ],
    );
    assert.equal(smooth.shifts.length, 0);
  });

  test('finds the scripted bottleneck and cause of every mock incident', () => {
    const events = mockEvents();
    const log = events.filter((e) => e.type !== 'tick');
    const r = detectBottlenecks(traceFromTicks(events), {
      end: 28800,
      minIntervalSec: 60,
      log,
    });
    for (const inc of MOCK_SCRIPT) {
      // The second half of each incident: the shifting phase is over by then.
      const t = inc.to - (inc.to - inc.from) / 4;
      const iv = at(r, t);
      assert.equal(iv.machineId, inc.bottleneck, `${inc.note} at ${t}`);
      assert.equal(iv.cause, inc.cause, `${inc.note} at ${t}`);
    }
    assert.deepEqual(
      r.shifts.map((s) => `${s.fromId}>${s.toId}:${s.cause}`),
      [
        'M05>M02:breakdown',
        'M02>M05:process',
        'M05>M03:changeover',
        'M03>M05:process',
        'M05>M03:rework',
        'M03>M05:process',
      ],
    );
    const [breakdown, , changeover, , rework] = r.shifts;
    assert.equal(breakdown.evidence.type, 'breakdown');
    assert.equal(breakdown.evidence.t, 7200);
    assert.equal(changeover.evidence.toBatch, 1);
    assert.deepEqual(
      { type: rework.evidence.type, from: rework.evidence.fromMachineId, n: rework.evidence.count },
      { type: 'rework', from: 'M04', n: 12 },
    );
    assert.ok(rework.causeShare > 0.9);
    assert.equal(r.primaryId, 'M05');
  });

  test('on an engine run, the slowest machine is the primary bottleneck', () => {
    const config = {
      stations: [station('M1'), station('M2', { speed: 40 }), station('M3', { speed: 55 })],
    };
    const run = simulate(config, { seed: 3, shiftMinutes: 120, trace: true, events: true });
    const r = detectBottlenecks(run.trace, { end: 7200, minIntervalSec: 60, log: run.log });
    assert.equal(r.primaryId, 'M2');
    assert.ok(r.machines.find((m) => m.id === 'M2').share > 0.9);
    assert.equal(at(r, 3600).cause, 'process');
    // Deterministic for a fixed seed.
    const again = simulate(config, { seed: 3, shiftMinutes: 120, trace: true });
    assert.deepEqual(detectBottlenecks(again.trace, { end: 7200, minIntervalSec: 60 }).shifts, [
      ...r.shifts.map((s) => ({ ...s, evidence: s.evidence && null })),
    ]);
  });

  test('a long breakdown moves the bottleneck and names the incident', () => {
    const config = {
      stations: [
        station('M1'),
        station('M2', { mtbfMin: 60, mttrMin: 20 }),
        station('M3', { speed: 50 }),
      ],
    };
    const run = simulate(config, { seed: 11, shiftMinutes: 480, trace: true, events: true });
    const r = detectBottlenecks(run.trace, { end: 28800, minIntervalSec: 60, log: run.log });
    const toBreakdown = r.shifts.filter((s) => s.toId === 'M2' && s.cause === 'breakdown');
    assert.ok(toBreakdown.length > 0);
    for (const s of toBreakdown) {
      assert.equal(s.evidence.type, 'breakdown');
      assert.ok(s.evidence.durationSec > 0);
    }
  });

  test('runReplications passes `each` options to every replication', () => {
    const seen = [];
    runReplications(
      { stations: [station('M1')] },
      {
        replications: 3,
        shiftMinutes: 10,
        each: { trace: true },
        onReplication: (i, run) => seen.push(Boolean(run.trace)),
      },
    );
    assert.deepEqual(seen, [true, true, true]);
  });
});
