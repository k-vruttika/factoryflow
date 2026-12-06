import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DOWNTIME_REASON_LABELS, REJECT_REASON_LABELS } from '@factoryflow/shared';
import { cn } from '../../lib/cn.js';
import { useTokenColors } from '../twin/useTokenColors.js';

// Charts for OEE Analytics (module 12). Colours come from the design tokens (read at runtime,
// updated with the theme); one value axis per chart; every chart has a hover tooltip and the
// same figures are available as a table on the page.

export const pct = (x, digits = 1) =>
  x === null || x === undefined || Number.isNaN(x) ? '–' : `${(x * 100).toFixed(digits)}%`;
export const int = (n) => Math.round(n ?? 0).toLocaleString('en-IN');
const shortDay = (day) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

const axis = (c) => ({
  stroke: c.border,
  tick: { fill: c.muted, fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
  tickLine: false,
});

/** Tooltip in the panel style; rows are [label, value, colour?]. */
function TipBox({ title, rows }) {
  return (
    <div className="rounded border bg-surface px-3 py-2 text-xs shadow-none">
      <p className="mb-1 font-medium text-text">{title}</p>
      {rows.map(([label, value, swatch]) => (
        <p key={label} className="flex items-center gap-2 text-muted">
          {swatch && (
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-sm"
              style={{ background: swatch }}
            />
          )}
          <span>{label}</span>
          <span className="ml-auto pl-3 font-mono text-text">{value}</span>
        </p>
      ))}
    </div>
  );
}

/**
 * The A × P × Q rings: three thin arcs around the OEE number. Rings are drawn in text and
 * muted tones; OEE below target turns the number orange (an alert), at or above it lime.
 */
export function OeeRings({ totals, target, previous }) {
  // Each factor has its own token colour, used by its ring and its legend dot.
  const parts = [
    ['Availability', totals.availability, 'stroke-cause-changeover', 'bg-cause-changeover'],
    ['Performance', totals.performance, 'stroke-text', 'bg-text'],
    ['Quality', totals.quality, 'stroke-cause-rework', 'bg-cause-rework'],
  ];
  const size = 156;
  const stroke = 9;
  const radii = [68, 55, 42];
  const below = totals.shifts > 0 && totals.oee < target;
  const delta = previous && previous.shifts ? (totals.oee - previous.oee) * 100 : null;
  return (
    <div className="flex flex-wrap items-center gap-5">
      <figure
        className="relative shrink-0"
        style={{ width: size, height: size }}
        aria-label={`OEE ${pct(totals.oee)}: availability ${pct(totals.availability)} × performance ${pct(totals.performance)} × quality ${pct(totals.quality)}`}
        role="img"
      >
        <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
          {parts.map(([label, value], i) => {
            const r = radii[i];
            const len = 2 * Math.PI * r;
            return (
              <g key={label} transform={`rotate(-90 ${size / 2} ${size / 2})`}>
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  strokeWidth={stroke}
                  className="stroke-surface2"
                />
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  strokeWidth={stroke}
                  strokeLinecap="round"
                  strokeDasharray={`${len * Math.max(0, Math.min(1, value))} ${len}`}
                  className={parts[i][2]}
                />
              </g>
            );
          })}
        </svg>
        <figcaption className="absolute inset-0 flex flex-col items-center justify-center">
          <span
            className={cn(
              'text-xl font-bold tabular-nums',
              below ? 'text-bottleneck' : totals.shifts ? 'text-good' : 'text-text',
            )}
          >
            {pct(totals.oee)}
          </span>
          <span className="text-2xs uppercase tracking-wider text-muted">OEE</span>
        </figcaption>
      </figure>
      <dl className="space-y-2 text-sm">
        {parts.map(([label, value, , dot]) => (
          <div key={label} className="flex items-center gap-3">
            <span aria-hidden="true" className={cn('h-2.5 w-2.5 rounded-full', dot)} />
            <dt className="w-24 text-muted">{label}</dt>
            <dd className="font-mono tabular-nums">{pct(value)}</dd>
          </div>
        ))}
        <div className="pt-1 text-2xs text-muted">
          Target {pct(target, 0)}
          {delta !== null && (
            <>
              {' · '}
              <span className={delta >= 0 ? 'text-good' : 'text-bottleneck'}>
                {delta >= 0 ? '+' : ''}
                {delta.toFixed(1)} pts
              </span>{' '}
              vs previous period
            </>
          )}
        </div>
      </dl>
    </div>
  );
}

/**
 * The trend's axis range: from 10 points under the lowest value (daily, rolling or target), in
 * 5-point steps, up to 5 points over the highest (at most 100%). Starts at 0 only for low OEE.
 */
export function trendDomain(days, target) {
  const values = days.flatMap((d) => [d.oee, d.rollingOee]).filter((v) => Number.isFinite(v));
  const min = Math.min(target, ...values);
  const max = Math.max(target, ...values);
  const lo = Math.max(0, Math.floor((min - 0.1) * 20) / 20);
  const hi = Math.min(1, Math.ceil((max + 0.05) * 20) / 20);
  return [lo, hi];
}

/** Daily OEE (bars) with the rolling 7-day OEE (line) and the target, one percentage axis. */
export function OeeTrend({ days, target, height = 280 }) {
  const c = useTokenColors();
  const data = days.map((d) => ({ ...d, label: shortDay(d.day) }));
  const [lo, hi] = trendDomain(days, target);
  const step = hi - lo > 0.4 ? 0.1 : 0.05;
  const ticks = [];
  for (let t = lo; t <= hi + 1e-9; t += step) ticks.push(Math.round(t * 100) / 100);
  return (
    <div>
      <ul className="mb-2 flex gap-4 text-2xs text-muted" aria-label="Legend">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-muted/60" /> Daily OEE
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-0.5 w-4 bg-text" /> Rolling 7-day
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-0 w-4 border-t border-dashed border-good" /> Target{' '}
          {pct(target, 0)}
        </li>
      </ul>
      <div
        style={{ height }}
        role="img"
        aria-label={`Daily and rolling 7-day OEE over ${days.length} days`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={data}
            margin={{ top: 8, right: 8, bottom: 0, left: -12 }}
            barCategoryGap={2}
          >
            <CartesianGrid vertical={false} stroke={c.border} strokeOpacity={0.6} />
            <XAxis dataKey="label" {...axis(c)} interval="preserveStartEnd" minTickGap={24} />
            <YAxis
              {...axis(c)}
              axisLine={false}
              domain={[lo, hi]}
              ticks={ticks}
              allowDataOverflow
              tickFormatter={(v) => pct(v, 0)}
            />
            <Tooltip
              cursor={{ fill: c.surface2, fillOpacity: 0.6 }}
              content={({ active, payload }) =>
                active && payload?.length ? (
                  <TipBox
                    title={payload[0].payload.day}
                    rows={[
                      ['Daily OEE', pct(payload[0].payload.oee), c.muted],
                      ['Rolling 7-day', pct(payload[0].payload.rollingOee), c.text],
                      ['Shifts', payload[0].payload.shifts],
                    ]}
                  />
                ) : null
              }
            />
            <ReferenceLine y={target} stroke={c.good} strokeDasharray="4 4" />
            <Bar
              dataKey="oee"
              fill={c.muted}
              fillOpacity={0.55}
              radius={[4, 4, 0, 0]}
              isAnimationActive={false}
            />
            <Line
              dataKey="rollingOee"
              stroke={c.text}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/**
 * Downtime colour per reason: [cause token, strength]. Minor stops are short equipment stops,
 * a lighter breakdown red; waiting for material is a flow stop, a lighter changeover blue.
 */
const DOWNTIME_COLORS = {
  breakdown: ['cause-breakdown', 1],
  changeover: ['cause-changeover', 1],
  minorStop: ['cause-breakdown', 0.6],
  material: ['cause-changeover', 0.6],
};

/** Downtime minutes by reason, horizontal, each bar named; colour by cause token. */
export function DowntimeBars({ rows }) {
  const c = useTokenColors();
  const data = rows.map((r) => {
    const [token, opacity] = DOWNTIME_COLORS[r.reason] ?? ['cause-process', 1];
    return {
      ...r,
      label: DOWNTIME_REASON_LABELS[r.reason] ?? r.reason,
      color: c[token],
      opacity,
    };
  });
  const total = rows.reduce((a, r) => a + r.minutes, 0);
  return (
    <div
      style={{ height: Math.max(120, data.length * 40 + 30) }}
      role="img"
      aria-label={`Downtime by reason, ${int(total)} minutes in all`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 0, right: 72, bottom: 0, left: 8 }}
          barCategoryGap={8}
        >
          <XAxis type="number" {...axis(c)} hide />
          <YAxis
            type="category"
            dataKey="label"
            {...axis(c)}
            axisLine={false}
            width={150}
            tick={{ fill: c.text, fontSize: 12 }}
          />
          <Tooltip
            cursor={{ fill: c.surface2, fillOpacity: 0.6 }}
            content={({ active, payload }) =>
              active && payload?.length ? (
                <TipBox
                  title={payload[0].payload.label}
                  rows={[
                    ['Minutes', int(payload[0].payload.minutes), payload[0].payload.color],
                    ['Stops', payload[0].payload.events],
                    ['Share', pct(total ? payload[0].payload.minutes / total : 0)],
                  ]}
                />
              ) : null
            }
          />
          <Bar
            dataKey="minutes"
            radius={[0, 4, 4, 0]}
            isAnimationActive={false}
            label={{
              position: 'right',
              fill: c.muted,
              fontSize: 11,
              formatter: (v) => `${int(v)} min`,
            }}
          >
            {data.map((d) => (
              <Cell key={d.reason} fill={d.color} fillOpacity={d.opacity} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * Reject Pareto: rejects by failed check, largest first. The "vital few" (the reasons that
 * make up the first 80%) are drawn in the rework cause colour, the rest muted; the running
 * share is in the tooltip and the table (no second axis).
 */
export function RejectPareto({ rows }) {
  const c = useTokenColors();
  const data = rows.map((r, i) => ({
    ...r,
    label: REJECT_REASON_LABELS[r.reason] ?? r.reason,
    vital: i === 0 || rows[i - 1].cumulativeShare < 0.8,
  }));
  return (
    <div>
      <ul className="mb-2 flex gap-4 text-2xs text-muted" aria-label="Legend">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-cause-rework" /> The checks
          behind 80% of rejects
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-muted/60" /> The rest
        </li>
      </ul>
      <div
        style={{ height: 220 }}
        role="img"
        aria-label={`Reject Pareto, ${data.length} failed checks`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 16, right: 8, bottom: 0, left: -8 }}
            barCategoryGap={6}
          >
            <CartesianGrid vertical={false} stroke={c.border} strokeOpacity={0.6} />
            <XAxis
              dataKey="label"
              {...axis(c)}
              tick={{ fill: c.text, fontSize: 11 }}
              interval={0}
            />
            <YAxis {...axis(c)} axisLine={false} tickFormatter={int} />
            <Tooltip
              cursor={{ fill: c.surface2, fillOpacity: 0.6 }}
              content={({ active, payload }) =>
                active && payload?.length ? (
                  <TipBox
                    title={payload[0].payload.label}
                    rows={[
                      ['Rejects', int(payload[0].payload.count)],
                      ['Share', pct(payload[0].payload.share)],
                      ['Running share', pct(payload[0].payload.cumulativeShare)],
                    ]}
                  />
                ) : null
              }
            />
            <Bar
              dataKey="count"
              radius={[4, 4, 0, 0]}
              isAnimationActive={false}
              label={{ position: 'top', fill: c.muted, fontSize: 11, formatter: (v) => int(v) }}
            >
              {data.map((d) => (
                <Cell
                  key={d.reason}
                  fill={d.vital ? c['cause-rework'] : c.muted}
                  fillOpacity={d.vital ? 1 : 0.55}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** How many shifts fell in each OEE class ($bucket); classes below target muted. */
export function OeeDistribution({ buckets, target }) {
  const c = useTokenColors();
  const data = buckets.map((b) => ({
    ...b,
    label: `${Math.round(b.min * 100)}–${Math.round(b.max * 100)}`,
  }));
  return (
    <div style={{ height: 180 }} role="img" aria-label="Shifts by OEE class">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          margin={{ top: 16, right: 8, bottom: 0, left: -20 }}
          barCategoryGap={2}
        >
          <XAxis dataKey="label" {...axis(c)} />
          <YAxis {...axis(c)} axisLine={false} allowDecimals={false} />
          <Tooltip
            cursor={{ fill: c.surface2, fillOpacity: 0.6 }}
            content={({ active, payload }) =>
              active && payload?.length ? (
                <TipBox
                  title={`OEE ${payload[0].payload.label}%`}
                  rows={[['Shifts', payload[0].payload.shifts]]}
                />
              ) : null
            }
          />
          <Bar
            dataKey="shifts"
            radius={[4, 4, 0, 0]}
            isAnimationActive={false}
            label={{ position: 'top', fill: c.muted, fontSize: 11, formatter: (v) => (v ? v : '') }}
          >
            {data.map((d) => (
              <Cell
                key={d.min}
                fill={d.min >= target ? c.text : c.muted}
                fillOpacity={d.min >= target ? 0.85 : 0.5}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
