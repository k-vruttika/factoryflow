import { describe, expect, test } from 'vitest';
import { trendDomain } from './charts.jsx';

describe('trendDomain', () => {
  test('fits the axis to the data with headroom, keeping the target in view', () => {
    const days = [
      { oee: 0.72, rollingOee: 0.74 },
      { oee: 0.78, rollingOee: 0.75 },
    ];
    expect(trendDomain(days, 0.85)).toEqual([0.6, 0.9]);
  });

  test('never goes below 0 or above 100%', () => {
    expect(trendDomain([{ oee: 0.05, rollingOee: null }], 0.98)).toEqual([0, 1]);
  });
});
