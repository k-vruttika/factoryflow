import { MACHINE_STATUSES } from '@factoryflow/shared';
import { Machine } from '../models/index.js';
import { openBreakdownWorkOrder } from './maintenance.js';

/**
 * Change-stream listener (SYNOPSIS 9.4 and 10.2): when a machine goes down, open its breakdown
 * work order. Works whoever changed the machine (the API, another instance, a script), because
 * it listens to the database rather than to a route.
 *
 * The filter is applied to the full document after the update: the updated field is
 * "state.status", and a dotted key cannot be matched inside the change event itself. Opening
 * the work order is idempotent (unique open breakdown per machine), so a replayed event or two
 * API instances watching at once still create one.
 *
 * On start, machines left down without a work order (the API was off when they went down) are
 * swept up. Returns { stop() }.
 */
export function startMachineWatch({ logger } = {}) {
  let stream = null;
  let stopped = false;

  const handle = async (machine) => {
    if (machine?.state?.status !== MACHINE_STATUSES.DOWN || machine.state.workOrderId) return;
    try {
      await openBreakdownWorkOrder(machine);
    } catch (err) {
      logger?.error(
        { err, machineId: String(machine._id) },
        'Could not open a breakdown work order',
      );
    }
  };

  const open = () => {
    if (stopped) return;
    stream = Machine.watch([{ $match: { operationType: { $in: ['update', 'replace'] } } }], {
      fullDocument: 'updateLookup',
    });
    stream.on('change', (change) => handle(change.fullDocument));
    stream.on('error', (err) => {
      logger?.warn({ err }, 'Machine change stream failed; reopening');
      stream?.close().catch(() => {});
      setTimeout(open, 2000).unref?.();
    });
  };

  const ready = (async () => {
    const orphans = await Machine.find({
      'state.status': MACHINE_STATUSES.DOWN,
      'state.workOrderId': null,
    }).lean();
    for (const m of orphans) await handle(m);
    open();
  })();

  return {
    ready,
    async stop() {
      stopped = true;
      await ready.catch(() => {});
      await stream?.close().catch(() => {});
    },
  };
}
