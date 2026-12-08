import { describe, expect, test } from 'vitest';
import { LINE_GAP, plantPlacement, productTypeOf, sceneLayout } from './frames.js';

const machine = (id, type, x) => ({ id, code: id.toUpperCase(), name: id, type, x });
// m1 → buffer → m2 → m3, left to right.
const line = {
  machines: [
    machine('m1', 'rinser', 0),
    machine('m2', 'filler', 400),
    machine('m3', 'packer', 600),
  ],
  buffers: [{ id: 'b1', name: 'Buffer', capacity: 10 }],
  layout: {
    nodes: [
      { id: 'm1', kind: 'machine', x: 0, y: 0 },
      { id: 'b1', kind: 'buffer', x: 200, y: 0 },
      { id: 'm2', kind: 'machine', x: 400, y: 0 },
      { id: 'm3', kind: 'machine', x: 600, y: 0 },
    ],
    edges: [
      { id: 'e1', from: 'm1', to: 'b1' },
      { id: 'e2', from: 'b1', to: 'm2' },
      { id: 'e3', from: 'm2', to: 'm3' },
    ],
  },
};

describe('3D factory helpers', () => {
  test('each conveyor knows the machines it joins, through a buffer', () => {
    const layout = sceneLayout(line);
    expect(layout.conveyors.map((c) => [c.id, c.upId, c.downId])).toEqual([
      ['e1', 'm1', 'm2'],
      ['e2', 'm1', 'm2'],
      ['e3', 'm2', 'm3'],
    ]);
  });

  test('what a line makes: from the run, else from its machines', () => {
    expect(productTypeOf(line, { products: [{ productType: 'solid' }] })).toBe('solid');
    expect(productTypeOf(line, null)).toBe('liquid');
    const oven = { machines: [{ type: 'feeder' }, { type: 'oven' }] };
    expect(productTypeOf(oven, { products: [{ productType: null }] })).toBe('solid');
    expect(productTypeOf({ machines: [{ type: 'augerFiller' }] })).toBe('powder');
  });

  test('lines sit side by side on the floor, centred, a gap apart', () => {
    const a = { size: [10, 3] };
    const b = { size: [14, 4] };
    const { rows, width } = plantPlacement([a, b, a]);
    expect(rows).toHaveLength(3);
    expect(width).toBe(14);
    expect(rows[1].z - rows[0].z).toBeCloseTo(rows[0].depth / 2 + LINE_GAP + rows[1].depth / 2);
    expect(rows[0].z + rows[2].z).toBeCloseTo(0); // centred
    expect(plantPlacement([]).rows).toEqual([]);
  });
});
