// Cost-aware line optimiser (module 08, SYNOPSIS 9.3): a genetic algorithm over each machine's
// speed and the buffer in front of it. Every candidate is simulated and scored on profit per
// hour from the unit price, the cost of scrapped units and the cost of the changes. Pure JS,
// like the rest of the engine; the server runs it in a worker thread.
import { runReplications } from './montecarlo.js';
import { createRng, mix32, toSeed } from './rng.js';
import { summarize } from './stats.js';

export const OPTIMISER_DEFAULTS = Object.freeze({
  population: 16,
  generations: 12,
  replications: 2,
  verifyReplications: 10,
  elite: 2,
  tournament: 3,
  crossoverRate: 0.9,
  mutationRate: 0.25,
  /** Speeds move in steps of this many units per minute. */
  speedStep: 0.5,
});

const roundTo = (v, step) => Math.round(v / step) * step;
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

/**
 * A genome is one { id, speed, buffer } per station in `bounds`, in that order.
 * bounds: [{ id, speed: [min, max], buffer: [min, max] }], with min = max for a fixed gene.
 */
export function baselineGenes(config, bounds) {
  const byId = new Map(config.stations.map((s) => [s.id, s]));
  return bounds.map((b) => {
    const s = byId.get(b.id);
    if (!s) throw new Error(`Unknown station ${b.id}`);
    return { id: b.id, speed: s.speed, buffer: s.bufferCapacity ?? b.buffer[0] };
  });
}

/** The config with a genome's speeds and buffers. */
export function applyGenes(config, genes) {
  const byId = new Map(genes.map((g) => [g.id, g]));
  return {
    ...config,
    stations: config.stations.map((s) => {
      const g = byId.get(s.id);
      return g ? { ...s, speed: g.speed, bufferCapacity: g.buffer } : s;
    }),
  };
}

/**
 * Profit per hour (paise) of one result. costs: { unitPrice, scrapCost } per unit,
 * speedCost per hour for each unit/min above the machine's current speed, bufferCost per hour
 * for each buffer place. Slowing a machine down earns nothing back.
 */
export function profitOf(kpis, genes, base, costs, observedHours) {
  const throughput = kpis.throughputPerHour ?? 0;
  const scrappedPerHour = observedHours > 0 ? (kpis.scrapped ?? 0) / observedHours : 0;
  const speedUp = genes.reduce((a, g, i) => a + Math.max(0, g.speed - base[i].speed), 0);
  const places = genes.reduce((a, g) => a + g.buffer, 0);
  const revenue = throughput * costs.unitPrice;
  const scrap = scrappedPerHour * costs.scrapCost;
  const changes = speedUp * costs.speedCost + places * costs.bufferCost;
  return { profit: revenue - scrap - changes, revenue, scrap, changes, throughput };
}

const keyOf = (genes) => genes.map((g) => `${g.speed}:${g.buffer}`).join('|');

/**
 * Search for the most profitable speeds and buffers.
 * options: bounds, costs, seed, shiftMinutes, warmupMinutes, population, generations,
 *   replications (per candidate; all candidates share the same seeds, so they are compared on
 *   the same random events), verifyReplications, onGeneration({ generation, best, mean, worst,
 *   bestGenes, evaluations }), shouldStop.
 * Returns { baseline, best, history, evaluations, verification }. The current line is always in
 * the first generation, so the best is never worse than it on the training seeds. The
 * verification compares baseline and best on fresh seeds, paired, with 95% intervals.
 */
export function optimise(config, options) {
  const o = { ...OPTIMISER_DEFAULTS, ...options };
  const { bounds, costs } = o;
  if (!Array.isArray(bounds) || bounds.length === 0) throw new Error('Nothing to optimise');
  if (o.population < 4) throw new Error('population must be at least 4');
  const seed = toSeed(o.seed ?? 1);
  const rng = createRng(mix32(seed ^ 0x5bd1e995));
  const shiftMinutes = o.shiftMinutes ?? 480;
  const warmupMinutes = o.warmupMinutes ?? config.warmupMin ?? 0;
  const observedHours = (shiftMinutes - warmupMinutes) / 60;
  const base = baselineGenes(config, bounds);
  const cache = new Map();
  let evaluations = 0;

  const evaluate = (genes) => {
    const key = keyOf(genes);
    const hit = cache.get(key);
    if (hit) return hit;
    const run = runReplications(applyGenes(config, genes), {
      seed,
      replications: o.replications,
      shiftMinutes,
      warmupMinutes,
      shouldStop: o.shouldStop,
    });
    const mean = Object.fromEntries(Object.entries(run.kpis).map(([k, v]) => [k, v.mean ?? 0]));
    const scored = { genes, ...profitOf(mean, genes, base, costs, observedHours) };
    cache.set(key, scored);
    evaluations += 1;
    return scored;
  };

  const randomGene = (b, i) => ({
    id: b.id,
    speed: roundTo(rng.uniform(b.speed[0], b.speed[1]), o.speedStep),
    buffer: Math.round(rng.uniform(b.buffer[0], b.buffer[1])),
    _i: i,
  });
  const tidy = (genes) =>
    genes.map((g, i) => ({
      id: g.id,
      speed: clamp(roundTo(g.speed, o.speedStep), bounds[i].speed),
      buffer: clamp(Math.round(g.buffer), bounds[i].buffer),
    }));
  const mutate = (genes) =>
    tidy(
      genes.map((g, i) => {
        const b = bounds[i];
        let { speed, buffer } = g;
        if (rng.next() < o.mutationRate) speed += rng.gaussian() * (b.speed[1] - b.speed[0]) * 0.25;
        if (rng.next() < o.mutationRate)
          buffer += rng.gaussian() * (b.buffer[1] - b.buffer[0]) * 0.25;
        return { id: g.id, speed, buffer };
      }),
    );
  const crossover = (a, b) =>
    rng.next() < o.crossoverRate
      ? a.map((g, i) => ({
          id: g.id,
          speed: rng.next() < 0.5 ? g.speed : b[i].speed,
          buffer: rng.next() < 0.5 ? g.buffer : b[i].buffer,
        }))
      : a.map((g) => ({ ...g }));
  const pick = (scored) => {
    let best = null;
    for (let k = 0; k < o.tournament; k++) {
      const c = scored[Math.floor(rng.next() * scored.length)];
      if (!best || c.profit > best.profit) best = c;
    }
    return best.genes;
  };

  // First generation: the current line, small changes to it, and random designs.
  let genomes = [tidy(base)];
  while (genomes.length < o.population) {
    genomes.push(genomes.length % 2 ? mutate(base) : tidy(bounds.map((b, i) => randomGene(b, i))));
  }

  const baseline = evaluate(tidy(base));
  let best = baseline;
  const history = [];
  for (let gen = 1; gen <= o.generations; gen++) {
    const scored = genomes.map(evaluate).sort((x, y) => y.profit - x.profit);
    if (scored[0].profit > best.profit) best = scored[0];
    const profits = scored.map((s) => s.profit);
    const stats = {
      generation: gen,
      best: best.profit,
      generationBest: profits[0],
      mean: profits.reduce((a, b) => a + b, 0) / profits.length,
      worst: profits.at(-1),
      bestThroughput: best.throughput,
      evaluations,
    };
    history.push(stats);
    o.onGeneration?.({ ...stats, bestGenes: best.genes });
    if (gen === o.generations) break;
    const next = scored.slice(0, o.elite).map((s) => s.genes);
    while (next.length < o.population) next.push(mutate(crossover(pick(scored), pick(scored))));
    genomes = next;
  }

  return {
    baseline,
    best,
    history,
    evaluations,
    verification: verify(config, base, best.genes, costs, {
      seed: mix32(seed + 0x2545f491),
      replications: o.verifyReplications,
      shiftMinutes,
      warmupMinutes,
      observedHours,
      shouldStop: o.shouldStop,
    }),
  };
}

/**
 * Baseline against the best on fresh seeds, replication by replication (common random
 * numbers), so the difference is the change and not luck. `proven` when the 95% interval of the
 * profit gain is above zero.
 */
export function verify(config, base, genes, costs, opts) {
  const runOf = (g) =>
    runReplications(applyGenes(config, g), {
      seed: opts.seed,
      replications: opts.replications,
      shiftMinutes: opts.shiftMinutes,
      warmupMinutes: opts.warmupMinutes,
      shouldStop: opts.shouldStop,
    }).perReplication.map((r) => profitOf(r.kpis, g, base, costs, opts.observedHours));
  const before = runOf(base);
  const after = runOf(genes);
  const pairs = before.map((b, i) => [b, after[i]]);
  const profitGain = summarize(pairs.map(([b, a]) => a.profit - b.profit));
  return {
    replications: pairs.length,
    before: {
      profit: summarize(before.map((r) => r.profit)),
      throughput: summarize(before.map((r) => r.throughput)),
    },
    after: {
      profit: summarize(after.map((r) => r.profit)),
      throughput: summarize(after.map((r) => r.throughput)),
    },
    gain: {
      profit: profitGain,
      throughput: summarize(pairs.map(([b, a]) => a.throughput - b.throughput)),
    },
    proven: profitGain.lo !== null && profitGain.lo > 0,
  };
}
