import { FIX_FIELDS } from '@factoryflow/shared';

const n0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${n0.format(Math.abs(v))}`;

/** "+212 units/h (+5.1%)" */
export function formatGain(gain) {
  if (!gain) return '';
  const rel =
    gain.relative == null
      ? ''
      : ` (${gain.relative >= 0 ? '+' : '−'}${Math.abs(gain.relative * 100).toFixed(1)}%)`;
  return `${signed(gain.delta)} units/h${rel}`;
}

/** "95% CI +180 to +244" */
export function formatGainCi(gain) {
  if (!gain || gain.lo == null) return gain ? `${gain.n} replication` : '';
  return `95% CI ${signed(gain.lo)} to ${signed(gain.hi)} · ${gain.n} paired replications`;
}

/** "MTBF 600 min → 1,200 min" */
export function formatChange(c) {
  const f = FIX_FIELDS[c.field];
  return { label: f.label, from: f.format(c.from), to: f.format(c.to) };
}

/** The best verified or applied fix of a run (largest gain), or null. */
export function bestVerified(suggestions) {
  return (
    (suggestions ?? [])
      .filter((s) => (s.status === 'verified' || s.status === 'applied') && s.gain)
      .sort((a, b) => b.gain.delta - a.gain.delta)[0] ?? null
  );
}
