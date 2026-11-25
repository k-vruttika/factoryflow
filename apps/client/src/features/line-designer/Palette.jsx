import { useRef } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { MACHINE_TYPE_LABELS, MACHINE_TYPE_VALUES } from '@factoryflow/shared';
import { cn } from '../../lib/cn.js';
import { MACHINE_ICONS } from './parts.jsx';

export const PALETTE_ITEMS = [
  ...MACHINE_TYPE_VALUES.map((type) => ({
    key: type,
    kind: 'machine',
    type,
    label: MACHINE_TYPE_LABELS[type],
  })),
  { key: 'buffer', kind: 'buffer', type: null, label: 'Buffer' },
];

export function PaletteChip({ item, className, ...props }) {
  const Icon = MACHINE_ICONS[item.type ?? 'buffer'];
  return (
    <span
      className={cn(
        'flex h-9 items-center gap-2 rounded border bg-surface px-2.5 text-sm',
        item.kind === 'buffer' && 'border-dashed',
        className,
      )}
      {...props}
    >
      <Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
      <span className="truncate">{item.label}</span>
    </span>
  );
}

function PaletteItem({ item, onAdd }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `palette:${item.key}`,
    data: { type: 'palette', item },
  });
  // A drag ends with a click on some browsers; ignore that one.
  const dragged = useRef(false);
  if (isDragging) dragged.current = true;
  return (
    <li>
      <button
        ref={setNodeRef}
        type="button"
        {...listeners}
        {...attributes}
        aria-roledescription="draggable palette item"
        aria-label={`Add ${item.label}`}
        title={`Drag onto the canvas, or click to add ${item.label}`}
        onClick={() => {
          if (dragged.current) {
            dragged.current = false;
            return;
          }
          onAdd(item);
        }}
        className={cn(
          'block w-full cursor-grab rounded text-left hover:bg-surface2',
          isDragging && 'opacity-40',
        )}
      >
        <PaletteChip item={item} className="pointer-events-none" />
      </button>
    </li>
  );
}

/** Machine types and the buffer. Drag onto the canvas, or click to add at the end. */
export function Palette({ onAdd }) {
  return (
    <aside aria-label="Palette" className="flex w-44 shrink-0 flex-col gap-2 overflow-y-auto">
      <h2 className="text-2xs font-medium uppercase tracking-wider text-muted">Machines</h2>
      <ul className="space-y-1.5">
        {PALETTE_ITEMS.filter((i) => i.kind === 'machine').map((item) => (
          <PaletteItem key={item.key} item={item} onAdd={onAdd} />
        ))}
      </ul>
      <h2 className="mt-2 text-2xs font-medium uppercase tracking-wider text-muted">Flow</h2>
      <ul className="space-y-1.5">
        {PALETTE_ITEMS.filter((i) => i.kind === 'buffer').map((item) => (
          <PaletteItem key={item.key} item={item} onAdd={onAdd} />
        ))}
      </ul>
      <p className="mt-2 text-2xs text-muted">
        Drag onto the canvas or click to add. Use the arrow on a node to connect it to the next
        step.
      </p>
    </aside>
  );
}
