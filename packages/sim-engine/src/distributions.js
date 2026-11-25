// Processing-time distributions, in seconds per unit (same shapes as the machine config).

/** Mean of a cycle-time distribution, in seconds. */
export function meanOf(ct) {
  switch (ct?.kind) {
    case 'fixed':
      return ct.value;
    case 'normal':
    case 'lognormal':
    case 'exponential':
      return ct.mean;
    case 'triangular':
      return (ct.min + ct.mode + ct.max) / 3;
    case 'uniform':
      return (ct.min + ct.max) / 2;
    default:
      return Number.NaN;
  }
}

/**
 * A sampler for one machine. `speed` (units per minute) sets the mean processing time to
 * 60 / speed seconds; the cycle-time distribution sets the shape and spread around that mean.
 * With the designer's defaults the two agree, so the factor is 1. Normal samples are truncated
 * at 1% of the mean so a time is never zero or negative.
 */
export function createSampler(rng, { cycleTime, speed }) {
  const base = meanOf(cycleTime);
  if (!(base > 0)) throw new Error(`Invalid cycle time ${JSON.stringify(cycleTime)}`);
  const factor = speed > 0 ? 60 / speed / base : 1;
  const floor = base * 0.01;
  const ct = cycleTime;
  let draw;
  switch (ct.kind) {
    case 'fixed':
      draw = () => ct.value;
      break;
    case 'normal':
      draw = () => Math.max(floor, ct.mean + ct.sd * rng.gaussian());
      break;
    case 'lognormal': {
      // Parameters of the underlying normal from the arithmetic mean and sd.
      const s2 = Math.log(1 + (ct.sd * ct.sd) / (ct.mean * ct.mean));
      const mu = Math.log(ct.mean) - s2 / 2;
      const sigma = Math.sqrt(s2);
      draw = () => Math.exp(mu + sigma * rng.gaussian());
      break;
    }
    case 'triangular':
      draw = () => rng.triangular(ct.min, ct.mode, ct.max);
      break;
    case 'uniform':
      draw = () => rng.uniform(ct.min, ct.max);
      break;
    case 'exponential':
      draw = () => rng.exponential(ct.mean);
      break;
    default:
      throw new Error(`Unknown cycle time kind ${ct.kind}`);
  }
  return { mean: base * factor, sample: () => draw() * factor };
}
