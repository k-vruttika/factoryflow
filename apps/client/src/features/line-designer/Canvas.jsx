import { forwardRef, useMemo } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { ArrowRight, X } from 'lucide-react';
import { MACHINE_TYPE_LABELS } from '@factoryflow/shared';
import { cn } from '../../lib/cn.js';
import { GRID, MIN_CANVAS, NODE_SIZE, nodeLabel } from './model.js';
import { MACHINE_ICONS } from './parts.jsx';

export const CANVAS_ID = 'canvas';

/** Only node drags snap; palette items follow the pointer and snap on drop. */
export function snapNodeDrags({ transform, active }) {
  if (active?.data.current?.type !== 'node') return transform;
  return {
    ...transform,
    x: Math.round(transform.x / GRID) * GRID,
    y: Math.round(transform.y / GRID) * GRID,
  };
}

function NodeCard({
  doc,
  node,
  machine,
  buffer,
  selected,
  editable,
  connect,
  issue,
  onSelect,
  onStartConnect,
  onPick,
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `node:${node.id}`,
    data: { type: 'node', id: node.id },
    disabled: !editable || Boolean(connect),
  });
  const draggable = editable && !connect;
  const size = NODE_SIZE[node.kind];
  const Icon = MACHINE_ICONS[machine?.type ?? 'buffer'];
  const label = nodeLabel(doc, node.id);
  const isSource = connect?.from === node.id;
  const isTarget = Boolean(connect) && !isSource;

  return (
    <div
      ref={setNodeRef}
      data-node-id={node.id}
      data-node-kind={node.kind}
      style={{
        left: node.x,
        top: node.y,
        width: size.w,
        height: size.h,
        transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
      }}
      className={cn(
        'group absolute flex select-none items-stretch rounded-md border bg-surface text-left transition-shadow',
        node.kind === 'buffer' && 'border-dashed bg-surface2',
        selected && 'ring-2 ring-text ring-offset-2 ring-offset-bg',
        isSource && 'outline-dashed outline-2 outline-offset-4 outline-text',
        isTarget && 'hover:ring-2 hover:ring-text',
        issue && 'border-bottleneck',
        isDragging && 'z-20 opacity-90 shadow-lg',
      )}
    >
      <button
        type="button"
        // Drag props only while the node can move: dnd-kit marks a disabled draggable
        // aria-disabled, which would announce a clickable node as disabled.
        {...(draggable ? listeners : {})}
        {...(draggable ? attributes : {})}
        aria-roledescription={draggable ? 'movable node' : undefined}
        aria-pressed={selected}
        aria-label={`${label}${machine ? `, ${MACHINE_TYPE_LABELS[machine.type]}` : ', buffer'}${isTarget ? '. Connect here' : ''}`}
        onClick={() => (isTarget ? onPick(node.id) : onSelect(node.id))}
        className={cn(
          'flex min-w-0 flex-1 flex-col justify-center gap-1 rounded-md px-3 py-2',
          editable && !connect ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
        )}
      >
        <span className="flex items-center gap-2">
          <Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          <span className="font-mono text-xs font-medium">{machine ? machine.code : 'BUFFER'}</span>
        </span>
        <span className="truncate text-sm font-medium">
          {machine ? machine.name : buffer?.name}
        </span>
        {buffer && <span className="font-mono text-2xs text-muted">cap {buffer.capacity}</span>}
        {machine && (
          <span className="truncate text-2xs text-muted">{MACHINE_TYPE_LABELS[machine.type]}</span>
        )}
      </button>
      {editable && !connect && (
        <button
          type="button"
          onClick={() => onStartConnect(node.id)}
          aria-label={`Connect ${label} to the next step`}
          title="Connect to the next step"
          className={cn(
            'absolute -right-3 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border bg-surface text-muted opacity-0 hover:text-text focus-visible:opacity-100 group-hover:opacity-100',
            selected && 'opacity-100',
          )}
        >
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function edgeGeometry(from, to) {
  const a = NODE_SIZE[from.kind];
  const b = NODE_SIZE[to.kind];
  const x1 = from.x + a.w;
  const y1 = from.y + a.h / 2;
  const x2 = to.x;
  const y2 = to.y + b.h / 2;
  const bend = Math.max(40, Math.abs(x2 - x1) / 2);
  return {
    d: `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2 - 6} ${y2}`,
    mid: { x: (x1 + x2) / 2, y: (y1 + y2) / 2 },
  };
}

/** The line layout: snap grid, nodes and connection arrows. */
export const Canvas = forwardRef(function Canvas(
  {
    doc,
    selection,
    editable,
    connect,
    issues,
    onSelect,
    onStartConnect,
    onPick,
    onDisconnect,
    onBackground,
  },
  scrollRef,
) {
  const { setNodeRef, isOver } = useDroppable({ id: CANVAS_ID, disabled: !editable });
  const nodesById = useMemo(() => new Map(doc.layout.nodes.map((n) => [n.id, n])), [doc]);
  const machines = useMemo(() => new Map(doc.machines.map((m) => [m.id, m])), [doc]);
  const buffers = useMemo(() => new Map(doc.buffers.map((b) => [b.id, b])), [doc]);
  const width = Math.max(MIN_CANVAS.w, ...doc.layout.nodes.map((n) => n.x + 400));
  const height = Math.max(MIN_CANVAS.h, ...doc.layout.nodes.map((n) => n.y + 300));

  return (
    <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto rounded-md border bg-bg">
      <div
        ref={setNodeRef}
        role="group"
        aria-label="Line layout canvas"
        data-testid="designer-canvas"
        onClick={(e) => e.target === e.currentTarget && onBackground()}
        className={cn('designer-grid relative', isOver && 'bg-surface2/40')}
        style={{ width, height }}
      >
        <svg
          className="pointer-events-none absolute inset-0"
          width={width}
          height={height}
          aria-hidden="true"
        >
          <defs>
            <marker
              id="ff-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" className="fill-muted" />
            </marker>
          </defs>
          {doc.layout.edges.map((e) => {
            const from = nodesById.get(e.from);
            const to = nodesById.get(e.to);
            if (!from || !to) return null;
            return (
              <path
                key={e.id}
                d={edgeGeometry(from, to).d}
                data-edge={`${e.from}>${e.to}`}
                className="fill-none stroke-muted"
                strokeWidth="2"
                markerEnd="url(#ff-arrow)"
              />
            );
          })}
        </svg>
        {editable &&
          doc.layout.edges.map((e) => {
            const from = nodesById.get(e.from);
            const to = nodesById.get(e.to);
            if (!from || !to) return null;
            const { mid } = edgeGeometry(from, to);
            return (
              <button
                key={e.id}
                type="button"
                onClick={() => onDisconnect(e.id)}
                aria-label={`Remove connection ${nodeLabel(doc, e.from)} to ${nodeLabel(doc, e.to)}`}
                title="Remove connection"
                style={{ left: mid.x - 10, top: mid.y - 10 }}
                className="absolute flex h-5 w-5 items-center justify-center rounded-full border bg-surface text-muted opacity-0 hover:text-text hover:opacity-100 focus-visible:opacity-100"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            );
          })}
        {doc.layout.nodes.length === 0 && (
          <p className="pointer-events-none absolute left-10 top-10 max-w-sm text-sm text-muted">
            {editable
              ? 'Empty line. Drag machines from the palette onto the grid, or click one to add it.'
              : 'This line has no machines yet.'}
          </p>
        )}
        {doc.layout.nodes.map((node) => (
          <NodeCard
            key={node.id}
            doc={doc}
            node={node}
            machine={machines.get(node.id)}
            buffer={buffers.get(node.id)}
            selected={selection === node.id}
            editable={editable}
            connect={connect}
            issue={issues.has(node.id)}
            onSelect={onSelect}
            onStartConnect={onStartConnect}
            onPick={onPick}
          />
        ))}
      </div>
    </div>
  );
});
