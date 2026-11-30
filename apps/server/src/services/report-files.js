import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import {
  DOWNTIME_REASON_LABELS,
  REJECT_REASON_LABELS,
  WORK_ORDER_STATUS_LABELS,
} from '@factoryflow/shared';

// PDF and Excel files for reports (module 18). Files are printed, so they use fixed print
// colours (black text, grey rules, orange only for "below target") rather than the UI tokens.

const INK = '#151617';
const MUTED = '#5E666B';
const RULE = '#D0D0CC';
const FILL = '#F1F1EE';
const ALERT = '#C2410C';
const BAR = '#5E666B';

const pct = (x) => (x === null || x === undefined ? '–' : `${(x * 100).toFixed(1)}%`);
const int = (n) => Math.round(n ?? 0).toLocaleString('en-IN');
const pts = (now, before) => {
  if (before === null || before === undefined) return 'no earlier data';
  const d = (now - before) * 100;
  return `${d >= 0 ? '+' : ''}${d.toFixed(1)} pts vs previous period`;
};
const reason = (r) => DOWNTIME_REASON_LABELS[r] ?? r;
const reject = (r) => REJECT_REASON_LABELS[r] ?? r;
const when = (d) => (d ? new Date(d).toISOString().slice(0, 16).replace('T', ' ') : '–');

// ---------- PDF ----------

function pdfBuffer(build) {
  return new Promise((resolve, reject_) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject_);
    build(doc);
    // Footer on every page.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const y = doc.page.height - 30;
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(MUTED)
        .text(`FactoryFlow · page ${i + 1} of ${range.count}`, 40, y, {
          width: doc.page.width - 80,
          align: 'right',
          lineBreak: false,
        });
    }
    doc.end();
  });
}

function header(doc, { title, subtitle, generatedAt }) {
  doc.font('Helvetica-Bold').fontSize(18).fillColor(INK).text(title, 40, 40);
  doc.moveDown(0.2).font('Helvetica').fontSize(10).fillColor(MUTED).text(subtitle);
  doc.text(`Generated ${when(generatedAt)} UTC`);
  doc.moveDown(0.8);
}

function section(doc, title) {
  if (doc.y > doc.page.height - 140) doc.addPage();
  doc.moveDown(0.6).font('Helvetica-Bold').fontSize(12).fillColor(INK).text(title, 40);
  doc.moveDown(0.3);
}

/** KPI boxes in one row. */
function kpis(doc, items) {
  const gap = 10;
  const width = (doc.page.width - 80 - gap * (items.length - 1)) / items.length;
  const top = doc.y;
  items.forEach((k, i) => {
    const x = 40 + i * (width + gap);
    doc.rect(x, top, width, 64).fillAndStroke(FILL, RULE);
    doc
      .fillColor(MUTED)
      .font('Helvetica')
      .fontSize(8)
      .text(k.label.toUpperCase(), x + 10, top + 9, { width: width - 20 });
    doc
      .fillColor(k.alert ? ALERT : INK)
      .font('Helvetica-Bold')
      .fontSize(20)
      .text(k.value, x + 10, top + 22, { width: width - 20 });
    if (k.note)
      doc
        .fillColor(MUTED)
        .font('Helvetica')
        .fontSize(7)
        .text(k.note, x + 10, top + 48, { width: width - 20 });
  });
  doc.y = top + 76;
  doc.x = 40;
}

/**
 * A table with a header row, page breaks and an optional bar column (`bar: 0..1`).
 * columns: [{ label, width (share of the page width), align, bar }]
 */
function table(doc, columns, rows) {
  const full = doc.page.width - 80;
  const widths = columns.map((c) => c.width * full);
  const rowH = 16;
  const drawHeader = () => {
    let x = 40;
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED);
    columns.forEach((c, i) => {
      doc.text(c.label, x + 3, y + 4, {
        width: widths[i] - 6,
        align: c.align ?? 'left',
        lineBreak: false,
      });
      x += widths[i];
    });
    doc
      .moveTo(40, y + rowH)
      .lineTo(40 + full, y + rowH)
      .strokeColor(RULE)
      .stroke();
    doc.y = y + rowH;
  };
  drawHeader();
  if (rows.length === 0) {
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(MUTED)
      .text('Nothing in this period.', 43, doc.y + 4);
    doc.y += rowH;
    return;
  }
  for (const row of rows) {
    if (doc.y > doc.page.height - 70) {
      doc.addPage();
      doc.y = 40;
      drawHeader();
    }
    let x = 40;
    const y = doc.y;
    columns.forEach((c, i) => {
      const cell = row[i];
      if (c.bar) {
        const w = Math.max(0, Math.min(1, cell?.value ?? 0)) * (widths[i] - 50);
        doc.rect(x + 3, y + 5, w, 7).fill(cell?.alert ? ALERT : BAR);
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(INK)
          .text(cell?.label ?? '', x + w + 6, y + 4, { width: 44, lineBreak: false });
      } else {
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(INK)
          .text(String(cell ?? ''), x + 3, y + 4, {
            width: widths[i] - 6,
            align: c.align ?? 'left',
            lineBreak: false,
            ellipsis: true,
          });
      }
      x += widths[i];
    });
    doc
      .moveTo(40, y + rowH)
      .lineTo(40 + full, y + rowH)
      .strokeColor(FILL)
      .stroke();
    doc.y = y + rowH;
  }
  doc.x = 40;
}

const oeeBar = (x, target) => ({ value: x, label: pct(x), alert: x < target });

export function oeePdf(data) {
  const { summary: s, previous, target } = data;
  return pdfBuffer((doc) => {
    header(doc, data);
    kpis(doc, [
      {
        label: 'OEE',
        value: pct(s.totals.oee),
        note: pts(s.totals.oee, previous?.oee),
        alert: s.totals.shifts > 0 && s.totals.oee < target,
      },
      {
        label: 'Availability',
        value: pct(s.totals.availability),
        note: `${int(s.totals.downtimeMin)} min down`,
      },
      {
        label: 'Performance',
        value: pct(s.totals.performance),
        note: `${int(s.totals.totalCount)} units made`,
      },
      { label: 'Quality', value: pct(s.totals.quality), note: `${int(s.totals.goodCount)} good` },
    ]);
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(MUTED)
      .text(
        `${s.totals.shifts} shifts logged. OEE = availability × performance × quality, summed over the shifts. Target ${pct(target)}.`,
        40,
      );

    section(doc, 'Daily OEE');
    table(
      doc,
      [
        { label: 'Day', width: 0.14 },
        { label: 'Shifts', width: 0.08, align: 'right' },
        { label: 'Availability', width: 0.13, align: 'right' },
        { label: 'Performance', width: 0.13, align: 'right' },
        { label: 'Quality', width: 0.11, align: 'right' },
        { label: 'OEE', width: 0.27, bar: true },
        { label: 'Rolling 7-day', width: 0.14, align: 'right' },
      ],
      s.byDay.map((d) => [
        d.day,
        d.shifts,
        pct(d.availability),
        pct(d.performance),
        pct(d.quality),
        oeeBar(d.oee, target),
        pct(d.rollingOee),
      ]),
    );

    section(doc, 'By shift');
    table(
      doc,
      [
        { label: 'Shift', width: 0.12 },
        { label: 'Shifts', width: 0.1, align: 'right' },
        { label: 'Availability', width: 0.15, align: 'right' },
        { label: 'Performance', width: 0.15, align: 'right' },
        { label: 'Quality', width: 0.13, align: 'right' },
        { label: 'OEE', width: 0.35, bar: true },
      ],
      s.byShift.map((r) => [
        r.shift,
        r.shifts,
        pct(r.availability),
        pct(r.performance),
        pct(r.quality),
        oeeBar(r.oee, target),
      ]),
    );

    if (s.byLine.length > 1) {
      section(doc, 'By line');
      table(
        doc,
        [
          { label: 'Line', width: 0.25 },
          { label: 'Units made', width: 0.15, align: 'right' },
          { label: 'Availability', width: 0.12, align: 'right' },
          { label: 'Performance', width: 0.12, align: 'right' },
          { label: 'Quality', width: 0.1, align: 'right' },
          { label: 'OEE', width: 0.26, bar: true },
        ],
        s.byLine.map((r) => [
          r.name,
          int(r.totalCount),
          pct(r.availability),
          pct(r.performance),
          pct(r.quality),
          oeeBar(r.oee, target),
        ]),
      );
    }

    const downTotal = s.downtime.reduce((a, d) => a + d.minutes, 0);
    section(doc, 'Downtime by reason');
    table(
      doc,
      [
        { label: 'Reason', width: 0.3 },
        { label: 'Stops', width: 0.12, align: 'right' },
        { label: 'Minutes', width: 0.15, align: 'right' },
        { label: 'Share', width: 0.43, bar: true },
      ],
      s.downtime.map((d) => [
        reason(d.reason),
        d.events,
        int(d.minutes),
        {
          value: downTotal ? d.minutes / downTotal : 0,
          label: pct(downTotal ? d.minutes / downTotal : 0),
        },
      ]),
    );

    section(doc, 'Reject Pareto');
    table(
      doc,
      [
        { label: 'Failed check', width: 0.3 },
        { label: 'Rejects', width: 0.15, align: 'right' },
        { label: 'Share', width: 0.35, bar: true },
        { label: 'Cumulative', width: 0.2, align: 'right' },
      ],
      s.rejects.map((r) => [
        reject(r.reason),
        int(r.count),
        { value: r.share, label: pct(r.share) },
        pct(r.cumulativeShare),
      ]),
    );

    section(doc, 'Lowest OEE shifts');
    table(
      doc,
      [
        { label: 'Day', width: 0.16 },
        { label: 'Shift', width: 0.1 },
        { label: 'Line', width: 0.2 },
        { label: 'Downtime', width: 0.14, align: 'right' },
        { label: 'A', width: 0.1, align: 'right' },
        { label: 'P', width: 0.1, align: 'right' },
        { label: 'Q', width: 0.1, align: 'right' },
        { label: 'OEE', width: 0.1, align: 'right' },
      ],
      s.worst.map((w) => [
        w.day,
        w.shift,
        w.lineName,
        `${int(w.downtimeMin)} min`,
        pct(w.availability),
        pct(w.performance),
        pct(w.quality),
        pct(w.oee),
      ]),
    );
  });
}

export function maintenancePdf(data) {
  const { stats: t, workOrders } = data;
  return pdfBuffer((doc) => {
    header(doc, data);
    kpis(doc, [
      {
        label: 'Work orders opened',
        value: int(t.opened),
        note: `${int(t.done)} done in the period`,
      },
      { label: 'Breakdowns', value: int(t.breakdowns), alert: t.breakdowns > 0 },
      { label: 'Breakdown downtime', value: `${int(t.downtimeMin)} min` },
      {
        label: 'Mean time to repair',
        value: t.mttrMin === null ? '–' : `${t.mttrMin.toFixed(0)} min`,
      },
    ]);
    section(doc, 'Breakdowns by machine');
    table(
      doc,
      [
        { label: 'Machine', width: 0.4 },
        { label: 'Breakdowns', width: 0.2, align: 'right' },
        { label: 'Downtime', width: 0.4, align: 'right' },
      ],
      t.byMachine.map((m) => [m.machine, m.breakdowns, `${int(m.downtimeMin)} min`]),
    );
    section(doc, 'Work orders');
    table(
      doc,
      [
        { label: 'Code', width: 0.14 },
        { label: 'Kind', width: 0.11 },
        { label: 'Machine', width: 0.17 },
        { label: 'Title', width: 0.24 },
        { label: 'Status', width: 0.1 },
        { label: 'Opened', width: 0.14 },
        { label: 'Down', width: 0.1, align: 'right' },
      ],
      workOrders.map((w) => [
        w.code,
        w.kind,
        w.machine,
        w.title,
        WORK_ORDER_STATUS_LABELS[w.status] ?? w.status,
        when(w.createdAt),
        w.downtimeMin ? `${w.downtimeMin} min` : '',
      ]),
    );
  });
}

// ---------- Excel ----------

const PCT = '0.0%';

function sheet(wb, name, columns, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width ?? 14,
    style: c.style,
  }));
  ws.getRow(1).font = { bold: true };
  ws.addRows(rows);
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return ws;
}

const ratioCols = [
  { header: 'Availability', key: 'availability', style: { numFmt: PCT } },
  { header: 'Performance', key: 'performance', style: { numFmt: PCT } },
  { header: 'Quality', key: 'quality', style: { numFmt: PCT } },
  { header: 'OEE', key: 'oee', style: { numFmt: PCT } },
];

function aboutSheet(wb, data, lines) {
  const ws = wb.addWorksheet('About');
  ws.columns = [{ width: 24 }, { width: 70 }];
  ws.addRows([
    [data.title],
    [],
    ['Plant', data.plantName],
    ['Line', data.lineName ?? 'All lines'],
    ['Period', `${data.from} to ${data.to}`],
    ['Generated (UTC)', when(data.generatedAt)],
    ...lines,
  ]);
  ws.getCell('A1').font = { bold: true, size: 14 };
}

export async function oeeXlsx(data) {
  const { summary: s, logs, target } = data;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FactoryFlow';
  wb.created = new Date(data.generatedAt);
  aboutSheet(wb, data, [
    ['OEE', pct(s.totals.oee)],
    ['Target', pct(target)],
    ['Shifts logged', s.totals.shifts],
    ['How', 'OEE = availability × performance × quality, from figures summed over the shifts.'],
  ]);
  sheet(
    wb,
    'Daily',
    [
      { header: 'Day', key: 'day', width: 12 },
      { header: 'Shifts', key: 'shifts', width: 8 },
      ...ratioCols,
      { header: 'Rolling 7-day OEE', key: 'rollingOee', width: 18, style: { numFmt: PCT } },
      { header: 'Units made', key: 'totalCount' },
      { header: 'Good', key: 'goodCount' },
      { header: 'Downtime (min)', key: 'downtimeMin' },
    ],
    s.byDay,
  );
  sheet(
    wb,
    'By shift',
    [
      { header: 'Shift', key: 'shift', width: 8 },
      { header: 'Shifts', key: 'shifts', width: 8 },
      ...ratioCols,
      { header: 'Units made', key: 'totalCount' },
      { header: 'Good', key: 'goodCount' },
      { header: 'Downtime (min)', key: 'downtimeMin' },
    ],
    s.byShift,
  );
  sheet(
    wb,
    'By line',
    [
      { header: 'Line', key: 'name', width: 20 },
      { header: 'Shifts', key: 'shifts', width: 8 },
      ...ratioCols,
      { header: 'Units made', key: 'totalCount' },
      { header: 'Good', key: 'goodCount' },
    ],
    s.byLine,
  );
  sheet(
    wb,
    'Downtime',
    [
      { header: 'Reason', key: 'reason', width: 22 },
      { header: 'Stops', key: 'events', width: 8 },
      { header: 'Minutes', key: 'minutes' },
    ],
    s.downtime.map((d) => ({ ...d, reason: reason(d.reason) })),
  );
  sheet(
    wb,
    'Rejects',
    [
      { header: 'Failed check', key: 'reason', width: 18 },
      { header: 'Rejects', key: 'count' },
      { header: 'Share', key: 'share', style: { numFmt: PCT } },
      { header: 'Cumulative', key: 'cumulativeShare', style: { numFmt: PCT } },
    ],
    s.rejects.map((r) => ({ ...r, reason: reject(r.reason) })),
  );
  sheet(
    wb,
    'Shift logs',
    [
      { header: 'Day', key: 'day', width: 12 },
      { header: 'Shift', key: 'shift', width: 7 },
      { header: 'Line', key: 'lineName', width: 14 },
      { header: 'Product', key: 'productName', width: 24 },
      { header: 'Planned (min)', key: 'plannedMin' },
      { header: 'Downtime (min)', key: 'downtimeMin' },
      { header: 'Ideal rate (/min)', key: 'idealRatePerMin', width: 16 },
      { header: 'Units made', key: 'totalCount' },
      { header: 'Good', key: 'goodCount' },
      ...ratioCols,
      { header: 'Notes', key: 'notes', width: 30 },
    ],
    logs,
  );
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function maintenanceXlsx(data) {
  const { stats: t, workOrders } = data;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FactoryFlow';
  wb.created = new Date(data.generatedAt);
  aboutSheet(wb, data, [
    ['Work orders opened', t.opened],
    ['Breakdowns', t.breakdowns],
    ['Breakdown downtime (min)', t.downtimeMin],
    ['Mean time to repair (min)', t.mttrMin === null ? '–' : Math.round(t.mttrMin)],
  ]);
  sheet(
    wb,
    'By machine',
    [
      { header: 'Machine', key: 'machine', width: 22 },
      { header: 'Breakdowns', key: 'breakdowns' },
      { header: 'Downtime (min)', key: 'downtimeMin' },
    ],
    t.byMachine,
  );
  sheet(
    wb,
    'Work orders',
    [
      { header: 'Code', key: 'code', width: 14 },
      { header: 'Kind', key: 'kind', width: 12 },
      { header: 'Priority', key: 'priority', width: 10 },
      { header: 'Machine', key: 'machine', width: 20 },
      { header: 'Title', key: 'title', width: 32 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Opened (UTC)', key: 'opened', width: 18 },
      { header: 'Done (UTC)', key: 'done', width: 18 },
      { header: 'Downtime (min)', key: 'downtimeMin' },
      { header: 'Resolution', key: 'resolution', width: 40 },
    ],
    workOrders.map((w) => ({
      ...w,
      status: WORK_ORDER_STATUS_LABELS[w.status] ?? w.status,
      opened: when(w.createdAt),
      done: when(w.doneAt),
    })),
  );
  return Buffer.from(await wb.xlsx.writeBuffer());
}
