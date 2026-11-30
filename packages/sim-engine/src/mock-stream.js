// A fixed, scripted event stream for a five-machine line (Line A: M01..M05). No randomness:
// the same events every time, so the 3D twin, the timeline and bottleneck detection can be
// built and tested without running the engine. The script also says which bottleneck and cause
// each incident should produce (ground truth for detection tests, SYNOPSIS 14).

export const MOCK_MACHINES = Object.freeze([
  { id: 'M01', code: 'M01', name: 'Rinser' },
  { id: 'M02', code: 'M02', name: 'Filler' },
  { id: 'M03', code: 'M03', name: 'Labeller' },
  { id: 'M04', code: 'M04', name: 'QC Inspection' },
  { id: 'M05', code: 'M05', name: 'Packer' },
]);

/**
 * Incidents, in seconds from the start of the shift. Outside them the packer (M05) is the
 * slowest machine and limits the line through normal processing.
 */
export const MOCK_SCRIPT = Object.freeze([
  { from: 0, to: 7200, bottleneck: 'M05', cause: 'process', note: 'Packer is the slowest' },
  {
    from: 7200,
    to: 7920,
    bottleneck: 'M02',
    cause: 'breakdown',
    note: 'Filler breaks down for 12 minutes',
  },
  { from: 7920, to: 12000, bottleneck: 'M05', cause: 'process', note: 'Back to normal' },
  {
    from: 12000,
    to: 12900,
    bottleneck: 'M03',
    cause: 'changeover',
    note: 'Labeller changes over to the next product',
  },
  { from: 12900, to: 18000, bottleneck: 'M05', cause: 'process', note: 'Back to normal' },
  {
    from: 18000,
    to: 21600,
    bottleneck: 'M03',
    cause: 'rework',
    note: 'Label rejects at M04 QC send rework back to the labeller',
  },
  { from: 21600, to: 28800, bottleneck: 'M05', cause: 'process', note: 'Back to normal' },
]);

const incidentAt = (t) => MOCK_SCRIPT.find((i) => t >= i.from && t < i.to) ?? MOCK_SCRIPT[0];

/**
 * State and queue of each machine at time t, from the script. In normal running the machines
 * upstream of the packer wait (blocked) one minute in four, staggered, as faster machines do in
 * front of a bottleneck; the packer never waits. So the Active Period Method finds the packer,
 * and during each incident the machine the script names.
 */
function snapshot(t) {
  const inc = incidentAt(t);
  const k = Math.floor(t / 60);
  const normal = (i) => ((k + i) % 4 === 0 ? 'blocked' : 'process');
  const states = { M01: normal(0), M02: normal(1), M03: normal(2), M04: normal(3), M05: 'process' };
  const queues = { M01: 0, M02: 1, M03: 3, M04: 2, M05: 8 };
  const since = t - inc.from;
  if (inc.cause === 'breakdown') {
    states.M02 = 'breakdown';
    states.M01 = 'blocked';
    queues.M02 = 2;
    if (since > 120) {
      states.M03 = 'starved';
      states.M04 = 'starved';
      queues.M03 = 0;
      queues.M04 = 0;
    }
    if (since > 300) {
      states.M05 = 'starved';
      queues.M05 = 0;
    }
  } else if (inc.cause === 'changeover') {
    states.M03 = 'changeover';
    states.M04 = 'starved';
    states.M05 = since > 240 ? 'starved' : 'process';
    if (since > 120) {
      states.M01 = 'blocked';
      states.M02 = 'blocked';
    }
    queues.M03 = 2;
    queues.M04 = 0;
    queues.M05 = since > 240 ? 0 : 3;
  } else if (inc.cause === 'rework') {
    states.M03 = 'rework';
    states.M01 = 'blocked';
    states.M02 = 'blocked';
    states.M05 = 'starved';
    queues.M03 = 2;
    queues.M05 = 1;
  }
  return { states, queues };
}

/**
 * Generator of the scripted events: a `tick` per machine every `tickSec` (state and queue),
 * plus the incident events (breakdown, repair, changeover, rework) at their times.
 * Events are in time order; ticks at the same instant follow the incident events.
 */
export function* mockEventStream({ shiftMinutes = 480, tickSec = 60 } = {}) {
  const end = shiftMinutes * 60;
  const incidents = [
    { t: 7200, type: 'breakdown', machineId: 'M02', durationSec: 720 },
    { t: 7920, type: 'repair', machineId: 'M02' },
    {
      t: 12000,
      type: 'changeover',
      machineId: 'M03',
      durationSec: 900,
      from: 'A',
      to: 'B',
      toBatch: 1,
    },
    ...Array.from({ length: 12 }, (_, k) => ({
      t: 18000 + k * 300,
      type: 'rework',
      machineId: 'M04',
      toMachineId: 'M03',
      unitId: 1000 + k,
    })),
  ].filter((e) => e.t < end);
  let next = 0;
  for (let t = 0; t < end; t += tickSec) {
    while (next < incidents.length && incidents[next].t <= t) yield incidents[next++];
    const { states, queues } = snapshot(t);
    for (const m of MOCK_MACHINES) {
      yield { t, type: 'tick', machineId: m.id, state: states[m.id], queue: queues[m.id] };
    }
  }
  while (next < incidents.length) yield incidents[next++];
}

/** The whole mock stream as an array. */
export const mockEvents = (options) => [...mockEventStream(options)];
