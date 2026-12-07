import { Worker } from 'node:worker_threads';
import mongoose from 'mongoose';
import {
  OPTIMISER_STATUSES as S,
  SOCKET_EVENTS,
  applyFix,
  describeChange,
} from '@factoryflow/shared';
import { badRequest, conflict, notFound } from '../errors.js';
import {
  OptimiserJob,
  Product,
  Scenario,
  toOptimiserJobDto,
  toScenarioDto,
} from '../models/index.js';
import { publishToPlant } from '../realtime/bus.js';
import { writeAudit } from './audit.js';
import { freeScenarioName } from './scenarios.js';

const WORKER = new URL('../jobs/optimiser-worker.js', import.meta.url);
/** Optimisations run one at a time per API process (each is hundreds of simulated shifts). */
export const MAX_RUNNING = 1;

/** Workers of the jobs running in this process, by job id. */
const running = new Map();
let log = null;
/** False on an API-only instance (JOB_PROCESSING=false): jobs wait for a processing one. */
let processing = true;

/** Set once at start-up: where the runner logs, and whether this process runs jobs. */
export function configureOptimiser({ logger, config }) {
  log = logger ?? null;
  processing = config?.JOB_PROCESSING ?? true;
}

const announce = (job) =>
  publishToPlant(job.plantId, SOCKET_EVENTS.OPTIMISER_PROGRESS, { job: toOptimiserJobDto(job) });

/** Speed and buffer ranges per chosen machine. The first buffer is fixed on a saturated line. */
export function boundsFor(config, { machineIds, maxSpeedUpPct, maxBuffer }) {
  const chosen = new Set(machineIds ?? config.stations.map((s) => s.id));
  const saturated = (config.arrival?.kind ?? 'saturated') === 'saturated';
  return config.stations
    .filter((s) => chosen.has(s.id))
    .map((s) => {
      const first = s.id === config.stations[0].id;
      const fixedBuffer = first && saturated;
      return {
        id: s.id,
        speed: [s.speed, Math.round(s.speed * (1 + maxSpeedUpPct / 100) * 2) / 2],
        buffer: fixedBuffer
          ? [s.bufferCapacity, s.bufferCapacity]
          : [1, Math.max(maxBuffer, s.bufferCapacity)],
      };
    });
}

/** The changes from the starting config to the best genes, in the AI fix format. */
export function changesOf(config, genes) {
  const byId = new Map(config.stations.map((s) => [s.id, s]));
  return genes.flatMap((g) => {
    const s = byId.get(g.id);
    const base = { machineId: s.id, machineCode: s.code, machineName: s.name };
    const out = [];
    if (g.speed !== s.speed) out.push({ ...base, field: 'speed', from: s.speed, to: g.speed });
    if (g.buffer !== s.bufferCapacity)
      out.push({ ...base, field: 'bufferCapacity', from: s.bufferCapacity, to: g.buffer });
    return out;
  });
}

async function unitPriceOf(scenario) {
  const productId = scenario.config?.batches?.find((b) => b.productId)?.productId;
  if (!productId) return null;
  const product = await Product.findById(productId, { pricePaise: 1 }).lean();
  return product?.pricePaise ?? null;
}

/** Queue an optimisation of a scenario (module 08). It starts when a runner is free. */
export async function createOptimiserJob(req, body) {
  const scenario = await Scenario.scoped(req.plantScope).findById(body.scenarioId).lean();
  if (!scenario) throw notFound('Scenario not found');
  const config = scenario.config;
  const ids = new Set(config.stations.map((s) => s.id));
  const machineIds = body.machineIds ?? [...ids];
  const unknown = machineIds.filter((id) => !ids.has(id));
  if (unknown.length) {
    throw badRequest('Unknown machine', [
      { path: ['machineIds'], message: `Not in this scenario: ${unknown.join(', ')}` },
    ]);
  }
  const unitPricePaise = body.unitPricePaise ?? (await unitPriceOf(scenario));
  if (!unitPricePaise) {
    throw badRequest('Unit price needed', [
      {
        path: ['unitPricePaise'],
        message: 'The scenario has no product with a price; enter the sale price of a unit',
      },
    ]);
  }
  const settings = {
    population: body.population,
    generations: body.generations,
    replications: body.replications,
    shiftMinutes: body.shiftMinutes,
    maxSpeedUpPct: body.maxSpeedUpPct,
    maxBuffer: body.maxBuffer,
    seed: body.seed ?? 1 + Math.floor(Math.random() * 2_000_000_000),
    machineIds,
  };
  const job = await OptimiserJob.create({
    plantId: scenario.plantId,
    lineId: scenario.lineId,
    scenarioId: scenario._id,
    scenarioName: scenario.name,
    settings,
    costs: {
      unitPricePaise,
      scrapCostPaise: body.scrapCostPaise ?? unitPricePaise,
      speedCostPaise: body.speedCostPaise,
      bufferCostPaise: body.bufferCostPaise,
    },
    config,
    bounds: boundsFor(config, settings),
    progress: { generation: 0, total: settings.generations, evaluations: 0 },
    createdBy: req.user.id,
  });
  announce(job.toObject());
  startNext();
  return job.toObject();
}

/** Start queued jobs while this process has a free runner. Claiming is atomic. */
export function startNext() {
  if (!processing || running.size >= MAX_RUNNING || mongoose.connection.readyState !== 1) return;
  OptimiserJob.findOneAndUpdate(
    { status: S.QUEUED },
    { $set: { status: S.RUNNING, startedAt: new Date() } },
    { sort: { createdAt: 1 }, returnDocument: 'after' },
  )
    .lean()
    .then((job) => {
      if (!job) return;
      run(job);
      startNext();
    })
    .catch((err) => log?.error({ err }, 'Could not start an optimisation'));
}

function run(job) {
  const id = String(job._id);
  const { costs, settings } = job;
  const worker = new Worker(WORKER, {
    workerData: {
      config: job.config,
      options: {
        bounds: job.bounds,
        costs: {
          unitPrice: costs.unitPricePaise,
          scrapCost: costs.scrapCostPaise,
          speedCost: costs.speedCostPaise,
          bufferCost: costs.bufferCostPaise,
        },
        population: settings.population,
        generations: settings.generations,
        replications: settings.replications,
        shiftMinutes: settings.shiftMinutes,
        seed: settings.seed,
      },
    },
  });
  running.set(id, worker);
  let settled = false;
  // Writes happen in order, so a late generation never lands after the final result.
  let chain = Promise.resolve();
  const then = (fn) => {
    chain = chain
      .then(fn)
      .catch((err) => log?.error({ err, jobId: id }, 'Optimiser update failed'));
  };
  const finish = (update) =>
    then(async () => {
      if (settled) return;
      settled = true;
      running.delete(id);
      const done = await OptimiserJob.findOneAndUpdate(
        { _id: id, status: S.RUNNING },
        { $set: { ...update, finishedAt: new Date() } },
        { returnDocument: 'after' },
      ).lean();
      if (done) announce(done);
      startNext();
    });

  worker.on('message', (msg) => {
    if (msg.type === 'generation') {
      then(async () => {
        const entry = {
          generation: msg.generation,
          best: msg.best,
          generationBest: msg.generationBest,
          mean: msg.mean,
          worst: msg.worst,
          bestThroughput: msg.bestThroughput,
        };
        const updated = await OptimiserJob.findOneAndUpdate(
          { _id: id, status: S.RUNNING },
          {
            $push: { history: entry },
            $set: {
              'progress.generation': msg.generation,
              'progress.evaluations': msg.evaluations,
            },
          },
          { returnDocument: 'after' },
        ).lean();
        // Cancelled from another API process: stop here too.
        if (!updated) return worker.terminate();
        announce(updated);
      });
    } else if (msg.type === 'done') {
      const r = msg.result;
      const pick = (s) => ({
        genes: s.genes,
        profit: s.profit,
        revenue: s.revenue,
        scrap: s.scrap,
        changes: s.changes,
        throughput: s.throughput,
      });
      finish({
        status: S.SUCCEEDED,
        result: {
          baseline: pick(r.baseline),
          best: pick(r.best),
          evaluations: r.evaluations,
          verification: r.verification,
        },
        changes: changesOf(job.config, r.best.genes),
      });
    } else if (msg.type === 'error') {
      finish({ status: S.FAILED, error: msg.message });
    }
  });
  worker.on('error', (err) => finish({ status: S.FAILED, error: err.message }));
  worker.on('exit', (code) => {
    if (!settled && code !== 0)
      finish({ status: S.FAILED, error: `The optimiser stopped (code ${code})` });
    running.delete(id);
  });
}

/** Cancel a queued or running optimisation. */
export async function cancelOptimiserJob(req, id) {
  const job = await OptimiserJob.scoped(req.plantScope).findOneAndUpdate(
    { _id: id, status: { $in: [S.QUEUED, S.RUNNING] } },
    { $set: { status: S.CANCELLED, finishedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!job) {
    const exists = await OptimiserJob.scoped(req.plantScope).exists({ _id: id });
    if (!exists) throw notFound('Optimisation not found');
    throw conflict('This optimisation has already finished');
  }
  const worker = running.get(String(id));
  if (worker) {
    running.delete(String(id));
    await worker.terminate();
    startNext();
  }
  const plain = job.toObject();
  announce(plain);
  return plain;
}

/**
 * At start-up: optimisations that were running when the API stopped cannot be resumed (the
 * search lives in the worker). They are marked failed; queued ones start.
 */
export async function recoverOptimiserJobs(logger) {
  const r = await OptimiserJob.updateMany(
    { status: S.RUNNING },
    {
      $set: {
        status: S.FAILED,
        error: 'Stopped when the server restarted; start it again',
        finishedAt: new Date(),
      },
    },
  );
  if (r.modifiedCount)
    logger?.warn({ jobs: r.modifiedCount }, 'Interrupted optimisations marked failed');
  startNext();
}

/**
 * Apply the best configuration of a finished optimisation as a new scenario under the one it
 * started from (approveChanges). Only a proven gain is applied. Audited, in one transaction.
 */
export async function applyOptimiserJob(req, id) {
  const job = await OptimiserJob.scoped(req.plantScope).findById(id).lean();
  if (!job) throw notFound('Optimisation not found');
  if (job.status !== S.SUCCEEDED) throw conflict('Only a finished optimisation can be applied');
  if (job.appliedScenarioId) throw conflict('This optimisation was already applied');
  if (!job.result?.verification?.proven) {
    throw conflict('The re-check did not prove a profit gain; nothing to apply');
  }
  const source = await Scenario.findById(job.scenarioId).lean();
  if (!source) throw conflict('The scenario of this optimisation no longer exists');
  const changes = job.changes.map(describeChange);
  const name = await freeScenarioName(source, `${job.scenarioName} optimised`);
  let scenario;
  let applied;
  await mongoose.connection.transaction(async (session) => {
    [scenario] = await Scenario.create(
      [
        {
          plantId: source.plantId,
          lineId: source.lineId,
          name,
          description:
            `Cost-aware optimisation: +₹${Math.round(job.result.verification.gain.profit.mean / 100).toLocaleString('en-IN')}/h profit (proven by re-simulation)`.slice(
              0,
              500,
            ),
          config: applyFix(job.config, job.changes),
          parentId: source._id,
          history: [{ version: 1, at: new Date(), by: req.user.id, action: 'clone', changes }],
          createdBy: req.user.id,
          updatedBy: req.user.id,
        },
      ],
      { session },
    );
    applied = await OptimiserJob.findOneAndUpdate(
      { _id: job._id, appliedScenarioId: null },
      { $set: { appliedScenarioId: scenario._id, appliedBy: req.user.id, appliedAt: new Date() } },
      { returnDocument: 'after', session },
    ).lean();
    if (!applied) throw conflict('Someone else applied this optimisation; reload it');
    await writeAudit(
      req,
      {
        action: 'scenario.create',
        entityType: 'scenario',
        entityId: scenario._id,
        plantId: scenario.plantId,
        summary: `Created scenario ${scenario.name} from a cost-aware optimisation`,
        after: { name: scenario.name, parentId: String(source._id), changes },
      },
      { session },
    );
    await writeAudit(
      req,
      {
        action: 'optimiser.apply',
        entityType: 'optimiserJob',
        entityId: job._id,
        plantId: job.plantId,
        summary: `Applied the optimisation of ${job.scenarioName} as scenario ${scenario.name}`,
        after: { scenarioId: String(scenario._id), changes },
      },
      { session },
    );
  });
  announce(applied);
  return { job: applied, scenario: toScenarioDto(scenario.toObject()) };
}

/** For tests and shutdown: stop every worker of this process. */
export async function stopOptimiserWorkers() {
  const workers = [...running.values()];
  running.clear();
  await Promise.all(workers.map((w) => w.terminate().catch(() => {})));
}
