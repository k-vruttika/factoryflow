import { useState } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import {
  BOARD_COLUMNS,
  WORK_ORDER_KINDS,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUS_LABELS,
  moveProblem,
} from '@factoryflow/shared';
import { Badge, Button, Modal, useToast } from '../../components/ui';
import { cn } from '../../lib/cn.js';
import { formatDateTime } from '../../lib/format.js';
import { errorMessage } from '../../store/api.js';
import {
  useCreateWorkOrderMutation,
  useReportBreakdownMutation,
} from '../../store/maintenanceApi.js';
import { FormError } from '../../pages/auth/AuthLayout.jsx';
import { inputClass } from '../line-designer/parts.jsx';
import { useLineNames } from '../lines/useCurrentLine.js';

export const PRIORITY_TONE = {
  low: 'neutral',
  normal: 'neutral',
  high: 'changeover',
  critical: 'bottleneck',
};
const KIND_LABEL = { breakdown: 'Breakdown', preventive: 'Preventive', corrective: 'Corrective' };
export const STATUS_TONE = { running: 'good', down: 'bottleneck', maintenance: 'changeover' };

function age(iso) {
  const min = Math.round((Date.now() - new Date(iso)) / 60_000);
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h`;
  return `${Math.round(min / 1440)} d`;
}

function Card({ wo, onOpen, selected }) {
  const lineName = useLineNames();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: wo.id,
    data: { wo },
    disabled: ['done', 'cancelled'].includes(wo.status),
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform) }}
      className={cn(
        'rounded-md border bg-surface p-3 text-sm shadow-sm',
        wo.priority === 'critical' && wo.status !== 'done' && 'border-bottleneck',
        isDragging && 'relative z-20 opacity-90',
        selected && 'outline outline-2 outline-text',
      )}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          className="min-w-0 flex-1 cursor-grab text-left active:cursor-grabbing"
          aria-label={`${wo.code}: ${wo.title}. ${KIND_LABEL[wo.kind]}, ${wo.priority} priority, ${wo.assignee ? `assigned to ${wo.assignee.name}` : 'not assigned'}. Press space to pick up and move with the arrow keys, or press Enter to open.`}
          onClick={() => onOpen(wo.id)}
          {...attributes}
          {...listeners}
        >
          <span className="flex items-center gap-1.5">
            <span className="font-mono text-2xs">{wo.code}</span>
            <Badge tone={PRIORITY_TONE[wo.priority]} className="capitalize">
              {wo.priority}
            </Badge>
            <span className="text-2xs text-muted">{KIND_LABEL[wo.kind]}</span>
          </span>
          <span className="mt-1 block font-medium leading-snug">{wo.title}</span>
          <span className="mt-1 block text-2xs text-muted">
            {lineName(wo.lineId) && <>{lineName(wo.lineId)} · </>}
            <span className="font-mono">{wo.machine.code}</span> {wo.machine.name} ·{' '}
            {age(wo.createdAt)}
          </span>
          <span className="mt-1 block text-2xs">
            {wo.assignee ? wo.assignee.name : <span className="text-muted">Unassigned</span>}
            {wo.status === 'done' && wo.downtimeMin !== null && (
              <span className="text-muted"> · down {wo.downtimeMin} min</span>
            )}
          </span>
        </button>
      </div>
    </li>
  );
}

function Column({ status, items, onOpen, selectedId }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section
      ref={setNodeRef}
      aria-label={`${WORK_ORDER_STATUS_LABELS[status]}, ${items.length}`}
      className={cn(
        'flex min-h-[24rem] flex-col rounded-md border bg-surface2/40 p-2',
        isOver && 'border-text',
      )}
    >
      <h2 className="mb-2 flex items-center justify-between px-1 text-sm font-medium">
        {WORK_ORDER_STATUS_LABELS[status]}
        <span className="font-mono text-2xs text-muted">{items.length}</span>
      </h2>
      <ol className="space-y-2">
        {items.map((wo) => (
          <Card key={wo.id} wo={wo} onOpen={onOpen} selected={wo.id === selectedId} />
        ))}
      </ol>
      {status === 'done' && <p className="mt-auto px-1 pt-2 text-2xs text-muted">Last 7 days</p>}
    </section>
  );
}

/** The Kanban board. Dropping a card on a column calls onDrop(workOrder, status). */
export function Board({ workOrders, onDrop, onOpen, selectedId }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    // Space picks a card up (arrows move it, space drops it); Enter opens it.
    useSensor(KeyboardSensor, {
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
    }),
  );
  const byStatus = Object.fromEntries(BOARD_COLUMNS.map((s) => [s, []]));
  for (const wo of workOrders) byStatus[wo.status]?.push(wo);
  const priorityRank = Object.fromEntries(WORK_ORDER_PRIORITIES.map((p, i) => [p, -i]));
  for (const s of BOARD_COLUMNS) {
    byStatus[s].sort((a, b) =>
      s === 'done'
        ? new Date(b.doneAt) - new Date(a.doneAt)
        : priorityRank[a.priority] - priorityRank[b.priority] ||
          new Date(a.createdAt) - new Date(b.createdAt),
    );
  }
  return (
    <DndContext
      sensors={sensors}
      onDragEnd={({ active, over }) => {
        if (!over) return;
        const wo = active.data.current?.wo;
        if (wo && over.id !== wo.status) onDrop(wo, over.id);
      }}
    >
      <div className="grid grid-cols-4 gap-3">
        {BOARD_COLUMNS.map((s) => (
          <Column key={s} status={s} items={byStatus[s]} onOpen={onOpen} selectedId={selectedId} />
        ))}
      </div>
    </DndContext>
  );
}

/**
 * What a move needs before it is sent: a technician for assigned and later, a resolution for
 * done. Shown when a card is dropped on such a column, and from the work order drawer.
 */
export function MoveDialog({ move, technicians, onConfirm, onClose }) {
  const { wo, to } = move;
  const [assigneeId, setAssigneeId] = useState(wo.assignee?.id ?? technicians[0]?.id ?? '');
  const [resolution, setResolution] = useState('');
  const needsTech = ['assigned', 'in_progress', 'done'].includes(to) && !wo.assignee;
  const needsResolution = to === 'done';
  const problem = moveProblem(wo.status, to, {
    assigneeId: needsTech ? assigneeId : wo.assignee?.id,
    resolution,
  });
  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${wo.code} → ${WORK_ORDER_STATUS_LABELS[to]}`}
      description={wo.title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={Boolean(problem)}
            onClick={() =>
              onConfirm({
                ...(needsTech && { assigneeId }),
                ...(needsResolution && { resolution }),
              })
            }
          >
            Move
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {needsTech && (
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Technician</span>
            <select
              className={inputClass}
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
            >
              {technicians.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.open} open)
                </option>
              ))}
            </select>
          </label>
        )}
        {needsResolution && (
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">What was done</span>
            <textarea
              className={cn(inputClass, 'h-24 py-2')}
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
              placeholder="e.g. Replaced the worn seal, tested 20 units"
            />
          </label>
        )}
        {problem && <p className="text-2xs text-muted">{problem}</p>}
      </div>
    </Modal>
  );
}

/** A work order's details and history, with "Move to" as the keyboard-friendly alternative. */
export function WorkOrderDetails({ wo, onMove }) {
  const lineName = useLineNames();
  const targets = ['open', 'assigned', 'in_progress', 'done', 'cancelled'].filter(
    (s) =>
      s !== wo.status && moveProblem(wo.status, s, { assigneeId: 'x', resolution: 'x' }) === null,
  );
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={PRIORITY_TONE[wo.priority]} className="capitalize">
          {wo.priority}
        </Badge>
        <span>{KIND_LABEL[wo.kind]}</span>
        <span className="text-muted">· {WORK_ORDER_STATUS_LABELS[wo.status]}</span>
      </div>
      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-y-1.5">
        <dt className="text-muted">Machine</dt>
        <dd>
          <span className="font-mono">{wo.machine.code}</span> {wo.machine.name}
          {lineName(wo.lineId) && <span className="text-muted"> · {lineName(wo.lineId)}</span>}
        </dd>
        <dt className="text-muted">Technician</dt>
        <dd>{wo.assignee?.name ?? 'Unassigned'}</dd>
        <dt className="text-muted">Opened</dt>
        <dd className="font-mono text-2xs leading-5">{formatDateTime(wo.createdAt)}</dd>
        {wo.dueAt && (
          <>
            <dt className="text-muted">Due</dt>
            <dd className="font-mono text-2xs leading-5">{formatDateTime(wo.dueAt)}</dd>
          </>
        )}
        {wo.downtimeMin !== null && (
          <>
            <dt className="text-muted">Downtime</dt>
            <dd className="font-mono text-2xs leading-5">{wo.downtimeMin} min</dd>
          </>
        )}
      </dl>
      {wo.description && <p className="whitespace-pre-wrap">{wo.description}</p>}
      {wo.resolution && (
        <div>
          <p className="text-2xs uppercase tracking-wider text-muted">Resolution</p>
          <p className="whitespace-pre-wrap">{wo.resolution}</p>
        </div>
      )}
      {targets.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {targets.map((s) => (
            <Button
              key={s}
              size="sm"
              variant={s === 'cancelled' ? 'ghost' : 'secondary'}
              onClick={() => onMove(wo, s)}
            >
              {s === 'cancelled' ? 'Cancel work order' : `Move to ${WORK_ORDER_STATUS_LABELS[s]}`}
            </Button>
          ))}
        </div>
      )}
      <div>
        <p className="mb-1 text-2xs uppercase tracking-wider text-muted">History</p>
        <ol className="space-y-1" aria-label="History">
          {wo.history.map((h, i) => (
            <li key={i} className="text-2xs">
              <span className="font-mono text-muted">{formatDateTime(h.at)}</span>{' '}
              {h.from ? `${WORK_ORDER_STATUS_LABELS[h.from]} → ` : ''}
              {WORK_ORDER_STATUS_LABELS[h.to]}
              {h.by?.name ? ` · ${h.by.name}` : ''}
              {h.note ? ` · ${h.note}` : ''}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** Report a machine down (any role); the server opens the breakdown work order. */
export function ReportBreakdownDialog({ machine, onClose }) {
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [report, { error, isLoading }] = useReportBreakdownMutation();
  async function submit() {
    const r = await report({ machineId: machine.id, reason });
    if (!r.error) {
      onClose();
      toast({
        title: `${machine.code} ${machine.name} reported down`,
        description: 'A breakdown work order is being opened for maintenance.',
        tone: 'alert',
      });
    }
  }
  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Report ${machine.code} ${machine.name} down`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={submit}
            loading={isLoading}
            disabled={reason.trim().length < 3}
          >
            Report breakdown
          </Button>
        </>
      }
    >
      <FormError>{errorMessage(error)}</FormError>
      <label className="block space-y-1.5 text-sm">
        <span className="font-medium">What happened</span>
        <textarea
          className={cn(inputClass, 'h-24 py-2')}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Filler nozzle jammed, bottles overflowing"
          autoFocus
        />
      </label>
    </Modal>
  );
}

/** A manual work order for a machine. */
export function NewWorkOrderDialog({ machines, technicians, onClose }) {
  const { toast } = useToast();
  const [form, setForm] = useState({
    machineId: machines[0]?.id ?? '',
    kind: 'corrective',
    title: '',
    description: '',
    priority: 'normal',
    assigneeId: '',
  });
  const [create, { error, isLoading }] = useCreateWorkOrderMutation();
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  async function submit() {
    const r = await create({ ...form, assigneeId: form.assigneeId || null });
    if (r.data) {
      onClose();
      toast({ title: `${r.data.workOrder.code} created`, tone: 'good' });
    }
  }
  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title="New work order"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            loading={isLoading}
            disabled={form.title.trim().length < 3 || !form.machineId}
          >
            Create
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <FormError>{errorMessage(error)}</FormError>
        <label className="block space-y-1.5">
          <span className="font-medium">Machine</span>
          <select className={inputClass} value={form.machineId} onChange={set('machineId')}>
            {machines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.code} {m.name} · {m.lineName}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="font-medium">Title</span>
          <input
            className={inputClass}
            value={form.title}
            onChange={set('title')}
            maxLength={120}
          />
        </label>
        <label className="block space-y-1.5">
          <span className="font-medium">Description</span>
          <textarea
            className={cn(inputClass, 'h-20 py-2')}
            value={form.description}
            onChange={set('description')}
          />
        </label>
        <div className="grid grid-cols-3 gap-3">
          <label className="block space-y-1.5">
            <span className="font-medium">Kind</span>
            <select className={inputClass} value={form.kind} onChange={set('kind')}>
              {WORK_ORDER_KINDS.filter((k) => k !== 'breakdown').map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="font-medium">Priority</span>
            <select className={inputClass} value={form.priority} onChange={set('priority')}>
              {WORK_ORDER_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p[0].toUpperCase() + p.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="font-medium">Technician</span>
            <select className={inputClass} value={form.assigneeId} onChange={set('assigneeId')}>
              <option value="">Unassigned</option>
              {technicians.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </Modal>
  );
}
