import { diffScenarioConfigs } from '@factoryflow/shared';
import { notFound } from '../errors.js';
import { Scenario, toScenarioDto } from '../models/index.js';

const POPULATE = [
  { path: 'createdBy', select: 'name' },
  { path: 'updatedBy', select: 'name' },
  { path: 'history.by', select: 'name' },
];

/** A scenario in the caller's plant scope, as the API returns it. */
export async function loadScenarioDto(scope, id) {
  const scenario = await Scenario.scoped(scope).findById(id).populate(POPULATE).lean();
  if (!scenario) throw notFound('Scenario not found');
  return toScenarioDto(scenario);
}

export const populateScenarios = (query) => query.populate(POPULATE);

/** Readable list of what an edit changed: name, description and every config difference. */
export function describeChanges(before, after) {
  const out = [];
  if (before.name !== after.name) out.push(`Name: ${before.name} → ${after.name}`);
  if ((before.description ?? '') !== (after.description ?? '')) out.push('Description changed');
  for (const row of diffScenarioConfigs(before.config, after.config)) {
    out.push(`${row.label}: ${row.before} → ${row.after}`);
  }
  return out;
}

/** "Line A baseline (copy)", then "(copy 2)", ... : the first name free on the line. */
export async function freeCloneName(source) {
  const base = `${source.name} (copy`.slice(0, 70);
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? `${base})` : `${base} ${n})`;
    const taken = await Scenario.exists({
      plantId: source.plantId,
      lineId: source.lineId,
      name,
    }).collation({ locale: 'en', strength: 2 });
    if (!taken) return name;
  }
  return `${base} ${Date.now()})`;
}

/** "Line A baseline + M02 fix", then "... 2", ...: the first name free on the line. */
export async function freeScenarioName(source, base) {
  const stem = base.slice(0, 74);
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? stem : `${stem} ${n}`;
    const taken = await Scenario.exists({
      plantId: source.plantId,
      lineId: source.lineId,
      name,
    }).collation({ locale: 'en', strength: 2 });
    if (!taken) return name;
  }
  return `${stem} ${Date.now()}`.slice(0, 80);
}
