import { useMemo } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Link } from 'react-router-dom';
import { GripVertical } from 'lucide-react';
import { PRODUCT_TYPE_LABELS } from '@factoryflow/shared';
import { Badge } from '../../components/ui';
import { cn } from '../../lib/cn.js';

const HOUR = 3_600_000;

export const fmtWhen = (iso) =>
  iso
    ? new Intl.DateTimeFormat('en-IN', {
        weekday: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(iso))
    : '—';

/** Axis marks: every 2, 6, 12 or 24 hours depending on the span. */
function ticks(start, end) {
  const spanH = (end - start) / HOUR;
  const step = spanH <= 16 ? 2 : spanH <= 48 ? 6 : spanH <= 120 ? 12 : 24;
  const first = Math.ceil(start / (step * HOUR)) * step * HOUR;
  const out = [];
  for (let t = first; t <= end; t += step * HOUR) out.push(t);
  return out;
}

function Row({ batch, index, range, canEdit, reservation, overlay = false }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: batch.id,
    disabled: !canEdit,
  });
  const [t0, t1] = range;
  const pct = (iso) => `${((new Date(iso) - t0) / (t1 - t0)) * 100}%`;
  const width = (a, b) => `${Math.max(((new Date(b) - new Date(a)) / (t1 - t0)) * 100, 0.4)}%`;
  const coStart = new Date(new Date(batch.start).getTime() - batch.changeoverMin * 60_000);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'grid grid-cols-[2rem_16rem_minmax(0,1fr)] items-center border-b border-border/60 bg-surface',
        isDragging && 'relative z-10 shadow-lg',
        overlay && 'opacity-90',
      )}
      aria-label={`${index + 1}. ${batch.code}, ${batch.productName}, ${batch.quantity.toLocaleString()} units, ${fmtWhen(batch.start)} to ${fmtWhen(batch.end)}${batch.changeoverMin ? `, after a ${batch.changeoverMin} minute changeover` : ''}${batch.late ? ', late' : ''}`}
    >
      {canEdit ? (
        <button
          type="button"
          className="flex h-10 w-8 cursor-grab items-center justify-center text-muted hover:text-text active:cursor-grabbing"
          aria-label={`Move ${batch.code}. Press space, then the arrow keys`}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : (
        <span className="w-8" />
      )}
      <div className="min-w-0 py-1.5 pr-3">
        <p className="flex items-center gap-1.5 truncate text-sm">
          <span className="font-mono text-2xs">{batch.code}</span>
          {batch.late && <Badge tone="bottleneck">Late</Badge>}
          {reservation === 'reserved' && <Badge tone="good">Packaging</Badge>}
          {batch.qc?.hold && <Badge tone="bottleneck">QC hold</Badge>}
          <Link to={`/trace/${batch.id}`} className="text-2xs text-muted underline">
            Trace
          </Link>
        </p>
        <p className="truncate text-2xs text-muted">
          {batch.productName} · {batch.quantity.toLocaleString()} ·{' '}
          {PRODUCT_TYPE_LABELS?.[batch.productType] ?? batch.productType} · due{' '}
          {fmtWhen(batch.dueDate)}
        </p>
      </div>
      <div className="relative h-10">
        {batch.changeoverMin > 0 && (
          <span
            title={`Changeover ${batch.changeoverMin} min`}
            className="absolute top-3 h-4 rounded-sm bg-cause-changeover/40 [background-image:repeating-linear-gradient(-45deg,transparent_0_3px,rgb(var(--cause-changeover)/0.7)_3px_5px)]"
            style={{ left: pct(coStart), width: width(coStart, batch.start) }}
          />
        )}
        <span
          title={`${fmtWhen(batch.start)} – ${fmtWhen(batch.end)}`}
          className={cn(
            'absolute top-2 flex h-6 items-center overflow-hidden rounded-sm border bg-surface2 px-1.5 text-2xs',
            batch.late && 'border-bottleneck',
          )}
          style={{ left: pct(batch.start), width: width(batch.start, batch.end) }}
        >
          <span className="truncate">{batch.productName}</span>
        </span>
      </div>
    </li>
  );
}

/**
 * The Gantt board of a line schedule. Rows are the batches in run order; drag a row (or use
 * space and the arrow keys on its handle) to move it. `onMove(batchId, toIndex)`.
 */
export function ScheduleBoard({ schedule, canEdit, reservations, onMove }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const range = useMemo(() => {
    const start = new Date(schedule.startAt).getTime();
    const end = Math.max(new Date(schedule.end).getTime(), start + 8 * HOUR);
    return [start, end + (end - start) * 0.02];
  }, [schedule.startAt, schedule.end]);
  const marks = ticks(range[0], range[1]);
  const ids = schedule.batches.map((b) => b.id);

  function onDragEnd({ active, over }) {
    if (!over || active.id === over.id) return;
    onMove(active.id, ids.indexOf(over.id));
  }

  return (
    <div className="rounded-md border">
      <div className="grid grid-cols-[2rem_16rem_minmax(0,1fr)] border-b bg-surface2/50 text-2xs text-muted">
        <span />
        <span className="px-0 py-2">Batch (run order)</span>
        <div className="relative h-8">
          {marks.map((t) => (
            <span
              key={t}
              className="absolute top-2 -translate-x-1/2 whitespace-nowrap font-mono"
              style={{ left: `${((t - range[0]) / (range[1] - range[0])) * 100}%` }}
            >
              {fmtWhen(new Date(t).toISOString())}
            </span>
          ))}
        </div>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ol aria-label="Schedule">
            {schedule.batches.map((b, i) => (
              <Row
                key={b.id}
                batch={b}
                index={i}
                range={range}
                canEdit={canEdit}
                reservation={reservations?.get(b.orderId)}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
    </div>
  );
}
