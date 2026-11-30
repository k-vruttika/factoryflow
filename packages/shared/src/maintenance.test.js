import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALERT_RULES,
  createWorkOrderSchema,
  moveProblem,
  moveWorkOrderSchema,
  nextPmDue,
  operatingHoursPerDay,
  pmIntervalDays,
} from './index.js';

test('work order moves on the board', () => {
  assert.equal(moveProblem('open', 'assigned', { assigneeId: 'u' }), null);
  assert.equal(moveProblem('open', 'assigned', {}), 'Assign a technician first');
  assert.equal(moveProblem('in_progress', 'done', { assigneeId: 'u' }), 'Describe what was done');
  assert.equal(
    moveProblem('in_progress', 'done', { assigneeId: 'u', resolution: 'Bearing swapped' }),
    null,
  );
  assert.match(
    moveProblem('open', 'done', { assigneeId: 'u', resolution: 'x' }),
    /cannot go from Open to Done/,
  );
  assert.match(moveProblem('done', 'open', {}), /cannot go from Done to Open/);
  assert.equal(moveProblem('open', 'cancelled', {}), null);
  assert.equal(moveProblem('assigned', 'assigned', {}), null);
});

test('preventive intervals come from MTBF and the plant shifts', () => {
  assert.equal(operatingHoursPerDay([]), 16);
  assert.equal(
    operatingHoursPerDay([
      { start: '06:00', end: '14:00' },
      { start: '14:00', end: '22:00' },
      { start: '22:00', end: '06:00' },
    ]),
    24,
  );
  // 0.8 × 3000 min = 40 h of running; at 8 h a day that is 5 days.
  assert.equal(pmIntervalDays(3000, 8), 5);
  // Short MTBFs never schedule more than once a day.
  assert.equal(pmIntervalDays(600, 16), 1);
  const due = nextPmDue('2026-12-01T00:00:00Z', 3000, 8);
  assert.equal(due.toISOString(), '2026-12-06T00:00:00.000Z');
});

test('alert rules and schemas', () => {
  assert.deepEqual(ALERT_RULES.breakdown.roles, ['maintenanceTech', 'plantManager']);
  assert.equal(ALERT_RULES['qc.hold'].email, true);
  assert.equal(ALERT_RULES['workorder.assigned'].assignee, true);
  const wo = createWorkOrderSchema.parse({ machineId: 'a'.repeat(24), title: 'Check belt' });
  assert.equal(wo.kind, 'corrective');
  assert.equal(wo.priority, 'normal');
  assert.equal(moveWorkOrderSchema.safeParse({ version: 1, status: 'nope' }).success, false);
});
