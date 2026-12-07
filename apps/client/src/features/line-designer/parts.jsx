import { useEffect, useId, useState } from 'react';
import {
  Archive,
  ArrowDownToLine,
  Blend,
  Box,
  Boxes,
  CircleAlert,
  CircleDot,
  Check,
  Drill,
  Droplets,
  Filter,
  Flame,
  FlaskConical,
  Gift,
  Layers,
  Loader2,
  Package,
  Scale,
  ScanEye,
  Shapes,
  Snowflake,
  Stamp,
  Tag,
} from 'lucide-react';
import { cn } from '../../lib/cn.js';
import { Button, Tooltip } from '../../components/ui';

export const MACHINE_ICONS = {
  rinser: Droplets,
  filler: FlaskConical,
  capper: CircleDot,
  sealer: Stamp,
  labeller: Tag,
  qcInspection: ScanEye,
  packer: Package,
  palletiser: Layers,
  feeder: ArrowDownToLine,
  former: Shapes,
  oven: Flame,
  cooler: Snowflake,
  wrapper: Gift,
  cartoner: Box,
  sifter: Filter,
  blender: Blend,
  augerFiller: Drill,
  checkweigher: Scale,
  casePacker: Boxes,
  buffer: Archive,
};

export const inputClass =
  'h-9 w-full rounded border bg-bg px-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-bottleneck';

const fmt = (value, scale) =>
  value === '' || value === null || value === undefined || Number.isNaN(value)
    ? ''
    : String(Number((value * scale).toFixed(6)));

/**
 * Numeric text input that keeps what you type ("0.", "1e") while emitting numbers, and
 * follows outside changes (undo, merge). Empty emits ''; non-numbers emit NaN, which the
 * shared schema reports as "Enter a number". `scale` shows fractions as percentages.
 */
export function NumberInput({ value, onChange, scale = 1, className, ...props }) {
  const [text, setText] = useState(() => fmt(value, scale));
  useEffect(() => {
    setText((current) => {
      const parsed = current.trim() === '' ? '' : Number(current) / scale;
      const same = parsed === value || (Number.isNaN(parsed) && Number.isNaN(value));
      return same ? current : fmt(value, scale);
    });
  }, [value, scale]);
  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={text}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        onChange(raw.trim() === '' ? '' : Number(raw) / scale);
      }}
      className={cn(inputClass, 'font-mono', className)}
      {...props}
    />
  );
}

/** Label + control + unit + error, wired with ids for screen readers. */
export function Field({ label, unit, error, hint, children, className }) {
  const id = useId();
  const errorId = error ? `${id}-err` : undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('space-y-1', className)}>
      <label
        htmlFor={id}
        className="flex items-baseline justify-between text-2xs font-medium text-muted"
      >
        <span>{label}</span>
        {unit && <span className="font-mono">{unit}</span>}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint && (
        <p id={hintId} className="text-2xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="border-l-2 border-bottleneck pl-2 text-2xs font-medium">
          {error}
        </p>
      )}
    </div>
  );
}

const SAVE_STATES = {
  saved: { label: 'Saved', icon: Check, tone: 'text-good' },
  pending: { label: 'Unsaved changes', icon: null, tone: 'text-muted' },
  saving: { label: 'Saving…', icon: Loader2, tone: 'text-muted', spin: true },
  invalid: { label: 'Not saved: fix the design', icon: CircleAlert, tone: 'text-bottleneck' },
  error: { label: 'Save failed', icon: CircleAlert, tone: 'text-bottleneck' },
  conflict: { label: 'Conflict', icon: CircleAlert, tone: 'text-bottleneck' },
};

/** Autosave status in the toolbar. Polite live region, so changes are announced once. */
export function SaveIndicator({ status, message, onRetry, onResolve, readOnly }) {
  if (readOnly) {
    return (
      <span className="text-2xs font-medium uppercase tracking-wide text-muted">View only</span>
    );
  }
  const s = SAVE_STATES[status] ?? SAVE_STATES.saved;
  const Icon = s.icon;
  return (
    <div className="flex items-center gap-2">
      <span
        role="status"
        aria-live="polite"
        data-save-status={status}
        title={message ?? undefined}
        className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm"
      >
        {Icon ? (
          <Icon className={cn('h-4 w-4', s.tone, s.spin && 'animate-spin')} aria-hidden="true" />
        ) : (
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-muted" />
        )}
        <span>{s.label}</span>
      </span>
      {status === 'error' && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      )}
      {status === 'conflict' && (
        <Button size="sm" variant="danger" onClick={onResolve}>
          Resolve
        </Button>
      )}
    </div>
  );
}

const initials = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '?';

/**
 * Co-editors on this line (Socket.IO presence). The one holding the layout lock gets a ring.
 * Shows nothing while the live connection is down.
 */
export function PresenceAvatars({ users, live, lockById }) {
  if (!live) {
    return (
      <span className="text-2xs text-muted" role="status">
        Offline: co-editors not shown
      </span>
    );
  }
  if (users.length === 0) return null;
  const shown = users.slice(0, 4);
  const names = users.map((u) => u.name).join(', ');
  return (
    <div className="flex items-center" role="group" aria-label={`Also here: ${names}`}>
      <ul className="flex -space-x-1.5">
        {shown.map((u) => (
          <li key={u.id}>
            <Tooltip content={`${u.name}${u.id === lockById ? ' · editing now' : ' · viewing'}`}>
              <span
                tabIndex={0}
                aria-label={`${u.name}${u.id === lockById ? ', editing now' : ', viewing'}`}
                className={cn(
                  'flex h-7 w-7 items-center justify-center rounded-full border-2 border-bg bg-surface2 text-2xs font-semibold',
                  u.id === lockById && 'outline outline-2 outline-offset-1 outline-text',
                )}
              >
                {initials(u.name)}
              </span>
            </Tooltip>
          </li>
        ))}
      </ul>
      {users.length > shown.length && (
        <span className="ml-1.5 text-2xs text-muted">+{users.length - shown.length}</span>
      )}
    </div>
  );
}
