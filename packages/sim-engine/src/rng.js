// Seeded random numbers. Pure JS: never the platform's unseeded generator, no Node or DOM APIs,
// so a seed always gives the same stream on every platform.

/** Normalise any number to an unsigned 32-bit seed. */
export const toSeed = (seed) => Number(seed) >>> 0;

/**
 * mulberry32: a small, fast 32-bit generator with a full 2^32 period. Returns a function giving
 * floats in [0, 1).
 */
export function mulberry32(seed) {
  let a = toSeed(seed);
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A well-mixed 32-bit hash (the murmur3 finaliser). */
export function mix32(x) {
  let h = toSeed(x);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Seed of replication `index` of a run with `seed`. Replication 0 uses the run seed itself, so a
 * one-replication run equals a plain simulate() with the same seed.
 */
export function replicationSeed(seed, index) {
  if (index === 0) return toSeed(seed);
  return mix32(toSeed(seed) ^ Math.imul(index, 0x9e3779b9));
}

/**
 * Independent streams per purpose (processing, failures, rejects, arrivals). Changing, say, one
 * machine's MTBF then does not shift the processing times of every other machine, which keeps
 * scenario comparisons fair (common random numbers).
 */
export function streamSeed(seed, stream) {
  return mix32(toSeed(seed) + Math.imul(stream + 1, 0x632be5ab));
}

/** A generator with the distribution helpers the engine needs. */
export function createRng(seed) {
  const next = mulberry32(seed);
  return {
    next,
    uniform: (min, max) => min + (max - min) * next(),
    /** Exponential with the given mean. 1 - u is in (0, 1], so the log is finite. */
    exponential: (mean) => -mean * Math.log(1 - next()),
    /** Standard normal by Box-Muller (one value per call, so the stream stays simple). */
    gaussian() {
      const u1 = 1 - next();
      const u2 = next();
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    },
    triangular(min, mode, max) {
      const u = next();
      const c = (mode - min) / (max - min);
      return u < c
        ? min + Math.sqrt(u * (max - min) * (mode - min))
        : max - Math.sqrt((1 - u) * (max - min) * (max - mode));
    },
  };
}
