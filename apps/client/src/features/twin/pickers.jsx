import { useMemo } from 'react';
import { cn } from '../../lib/cn.js';
import { formatDateTime } from '../../lib/format.js';
import { useListSimulationsInfiniteQuery } from '../../store/simulationApi.js';
import { formatShift } from '../simulations/format.js';
import { inputClass } from '../line-designer/parts.jsx';

/** The line select. `allowAll` adds "All lines" (value '' / null). */
export function LinePicker({ lines, value, onChange, className, allowAll = false }) {
  return (
    <label className={cn('flex items-center gap-2 text-sm', className)}>
      <span className="text-muted">Line</span>
      <select
        className={cn(inputClass, 'w-48')}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        disabled={lines.length === 0}
      >
        {allowAll && <option value="">All lines</option>}
        {lines.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Finished runs of a line, newest first; empty value = the latest analysed run. */
export function LineRunPicker({ lineId, value, onChange, className }) {
  const runs = useListSimulationsInfiniteQuery(
    { lineId, status: 'succeeded', limit: 30 },
    { skip: !lineId },
  );
  const rows = useMemo(() => runs.data?.pages.flatMap((p) => p.data) ?? [], [runs.data]);
  return (
    <label className={cn('flex items-center gap-2 text-sm', className)}>
      <span className="text-muted">Run</span>
      <select
        className={cn(inputClass, 'w-[26rem]')}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        disabled={runs.isLoading}
      >
        <option value="">Latest finished run</option>
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {r.scenarioName} · seed {r.seed} · {r.replications}× {formatShift(r.shiftMinutes)} ·{' '}
            {formatDateTime(r.finishedAt)}
          </option>
        ))}
      </select>
    </label>
  );
}
