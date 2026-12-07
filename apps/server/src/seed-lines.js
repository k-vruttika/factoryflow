// The three demo production lines (seed). One flow each; `buffers` sit in front of the machine
// that follows the named one. Each line has its own typical disruption, so cause attribution
// shows variety: Line A rework (QC rejects sent back to the Labeller), Line B breakdowns (the
// Oven), Line C changeovers (the Auger Filler between powder products).

const N = (sd) => ({ kind: 'normal', mean: 1, sd });
const FIXED = { kind: 'fixed', value: 1 };
const m = (code, name, type, speed, cycleTime, mtbfMin, mttrMin, extra = {}) => ({
  code,
  name,
  type,
  speed,
  cycleTime,
  mtbfMin,
  mttrMin,
  changeover: { sameTypeMin: extra.same ?? 5, crossTypeMin: extra.cross ?? 20 },
  rejectRate: extra.reject ?? 0.003,
});

export const SEED_LINES = [
  {
    key: 'A',
    name: 'Line A',
    description:
      'Liquid bottling: juice and water, packed in cases of 12. Typical disruption: rework from QC rejects. Demo data from npm run seed.',
    productType: 'liquid',
    packSize: 12,
    machines: [
      m('M01', 'Rinser', 'rinser', 60, N(0.08), 1200, 10),
      m('M02', 'Filler', 'filler', 52, N(0.1), 900, 12, { same: 10, cross: 30 }),
      // Code M06: added after M01-M05 existed, so their codes and ids stay as they were.
      m('M06', 'Capper', 'capper', 56, N(0.08), 1000, 10),
      m(
        'M03',
        'Labeller',
        'labeller',
        50,
        { kind: 'triangular', min: 0.85, mode: 1, max: 1.3 },
        2400,
        10,
      ),
      m('M04', 'QC Inspection', 'qcInspection', 58, FIXED, 2000, 8, { reject: 0.16 }),
      m('M05', 'Packer', 'packer', 60, N(0.1), 1500, 12),
    ],
    buffers: [
      { after: 'M01', name: 'Rinse conveyor', capacity: 20 },
      { after: 'M02', name: 'Accumulation table', capacity: 20 },
      { after: 'M06', name: 'Label infeed', capacity: 60 },
      { after: 'M03', name: 'QC conveyor', capacity: 20 },
      { after: 'M04', name: 'Pack infeed', capacity: 20 },
    ],
  },
  {
    key: 'B',
    name: 'Line B',
    description:
      'Solid packaging: biscuits and tablets, packed in cartons of 24. Typical disruption: Oven breakdowns. Demo data from npm run seed.',
    productType: 'solid',
    packSize: 24,
    machines: [
      m('M01', 'Feeder', 'feeder', 70, N(0.08), 1200, 10),
      m('M02', 'Former', 'former', 64, N(0.1), 900, 12),
      m('M03', 'Oven / Dryer', 'oven', 52, N(0.05), 150, 28),
      m('M04', 'Cooling', 'cooler', 60, FIXED, 1440, 10),
      m('M05', 'QC Inspection', 'qcInspection', 62, FIXED, 2000, 8, { reject: 0.01 }),
      m('M06', 'Wrapper', 'wrapper', 58, N(0.12), 1100, 12),
      m('M07', 'Cartoner', 'cartoner', 62, N(0.1), 1200, 15),
    ],
    buffers: [
      { after: 'M01', name: 'Dough hopper', capacity: 20 },
      { after: 'M02', name: 'Oven infeed', capacity: 20 },
      { after: 'M03', name: 'Cooling conveyor', capacity: 20 },
      { after: 'M04', name: 'Inspection conveyor', capacity: 20 },
      { after: 'M05', name: 'Wrap infeed', capacity: 20 },
      { after: 'M06', name: 'Carton infeed', capacity: 20 },
    ],
  },
  {
    key: 'C',
    name: 'Line C',
    description:
      'Powder filling: detergent and flour pouches, packed in cases of 6. Typical disruption: Auger Filler changeovers. Demo data from npm run seed.',
    productType: 'powder',
    packSize: 6,
    machines: [
      m('M01', 'Sifter', 'sifter', 46, N(0.1), 1500, 12),
      m('M02', 'Blender', 'blender', 44, { kind: 'uniform', min: 0.9, max: 1.1 }, 1500, 15),
      m('M03', 'Auger Filler', 'augerFiller', 40, N(0.08), 1500, 12, { same: 40, cross: 60 }),
      m('M04', 'Sealer', 'sealer', 44, N(0.08), 1400, 10),
      m('M05', 'Checkweigher', 'checkweigher', 48, FIXED, 2500, 8, { reject: 0.015 }),
      m('M06', 'QC Inspection', 'qcInspection', 48, FIXED, 2000, 8),
      m('M07', 'Case Packer', 'casePacker', 47, N(0.1), 1200, 15),
    ],
    buffers: [
      { after: 'M01', name: 'Sifted powder bin', capacity: 20 },
      { after: 'M02', name: 'Filler hopper', capacity: 20 },
      { after: 'M03', name: 'Seal conveyor', capacity: 20 },
      { after: 'M04', name: 'Weigh conveyor', capacity: 20 },
      { after: 'M05', name: 'Inspection conveyor', capacity: 20 },
      { after: 'M06', name: 'Case infeed', capacity: 20 },
    ],
  },
];

/** Products made on each line (two per line). */
export const SEED_LINE_PRODUCTS = {
  A: ['MJ-500', 'MW-1000'],
  B: ['BB-12', 'VT-30'],
  C: ['DP-1000', 'WF-1000'],
};

/** The baseline scenario's production sequence per line (Line C alternates products). */
export const SEED_LINE_BATCHES = {
  A: [['MJ-500', 50_000]],
  B: [['BB-12', 50_000]],
  C: [
    ['DP-1000', 2500],
    ['WF-1000', 2500],
    ['DP-1000', 2500],
    ['WF-1000', 2500],
    ['DP-1000', 10_000],
  ],
};
