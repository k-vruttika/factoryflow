const UNITS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
const PATTERN = /^(\d+)(ms|s|m|h|d)$/;

/** "15m" -> 900000. Returns NaN for anything else, so callers can validate. */
export function parseDuration(value) {
  const match = PATTERN.exec(String(value).trim());
  return match ? Number(match[1]) * UNITS[match[2]] : Number.NaN;
}
