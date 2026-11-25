import { Trash2, Workflow } from 'lucide-react';
import {
  CYCLE_TIME_KINDS,
  CYCLE_TIME_LABELS,
  CYCLE_TIME_PARAMS,
  MACHINE_TYPE_LABELS,
  MACHINE_TYPE_VALUES,
  meanCycleSeconds,
  orderFlow,
} from '@factoryflow/shared';
import { Button } from '../../components/ui';
import { Field, NumberInput, inputClass } from './parts.jsx';
import { nodeLabel } from './model.js';

const PARAM_LABELS = {
  value: 'Time',
  mean: 'Mean',
  sd: 'Std dev',
  min: 'Min',
  mode: 'Mode',
  max: 'Max',
};

/** Reasonable parameters when switching distribution, centred on the current mean. */
function convertCycleTime(ct, kind) {
  const mean = Number.isFinite(meanCycleSeconds(ct)) ? Number(meanCycleSeconds(ct).toFixed(3)) : 1;
  const r = (v) => Number(v.toFixed(3));
  switch (kind) {
    case 'fixed':
      return { kind, value: mean };
    case 'normal':
    case 'lognormal':
      return { kind, mean, sd: r(mean * 0.1) };
    case 'triangular':
      return { kind, min: r(mean * 0.8), mode: mean, max: r(mean * 1.2) };
    case 'uniform':
      return { kind, min: r(mean * 0.8), max: r(mean * 1.2) };
    default:
      return { kind, mean };
  }
}

/** "Feeds into" select: an accessible way to connect without the canvas. */
function NextStep({ doc, id, editable, onConnect, onDisconnectFrom }) {
  const current = doc.layout.edges.find((e) => e.from === id)?.to ?? '';
  return (
    <Field label="Feeds into">
      {(ids) => (
        <select
          {...ids}
          className={inputClass}
          value={current}
          disabled={!editable}
          onChange={(e) => (e.target.value ? onConnect(id, e.target.value) : onDisconnectFrom(id))}
        >
          <option value="">Nothing (end of line)</option>
          {doc.layout.nodes
            .filter((n) => n.id !== id)
            .map((n) => (
              <option key={n.id} value={n.id}>
                {nodeLabel(doc, n.id)}
              </option>
            ))}
        </select>
      )}
    </Field>
  );
}

function MachineFields({
  doc,
  machine,
  index,
  errors,
  editable,
  dispatch,
  onConnect,
  onDisconnectFrom,
  onRemove,
}) {
  const err = (path) => errors.get(`machines.${index}.${path}`);
  const set = (field, value, key = field) =>
    dispatch({
      type: 'updateMachine',
      id: machine.id,
      patch: { [field]: value },
      coalesce: `${machine.id}.${key}`,
    });
  const node = doc.layout.nodes.find((n) => n.id === machine.id);
  const ct = machine.cycleTime ?? {};
  const params = CYCLE_TIME_PARAMS[ct.kind] ?? [];
  const cycleError =
    errors.get(`machines.${index}.cycleTime`) ??
    params.map((p) => err(`cycleTime.${p}`)).find(Boolean);

  return (
    <fieldset disabled={!editable} className="space-y-3" aria-label={`${machine.code} parameters`}>
      <div className="grid grid-cols-[5.5rem_1fr] gap-2">
        <Field label="Code" error={err('code')}>
          {(ids) => (
            <input
              {...ids}
              className={`${inputClass} font-mono uppercase`}
              value={machine.code}
              onChange={(e) => set('code', e.target.value.toUpperCase())}
            />
          )}
        </Field>
        <Field label="Name" error={err('name')}>
          {(ids) => (
            <input
              {...ids}
              className={inputClass}
              value={machine.name}
              onChange={(e) => set('name', e.target.value)}
            />
          )}
        </Field>
      </div>
      <Field label="Type" error={err('type')}>
        {(ids) => (
          <select
            {...ids}
            className={inputClass}
            value={machine.type}
            onChange={(e) => set('type', e.target.value)}
          >
            {MACHINE_TYPE_VALUES.map((t) => (
              <option key={t} value={t}>
                {MACHINE_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Rated speed" unit="units/min" error={err('speed')}>
        {(ids) => <NumberInput {...ids} value={machine.speed} onChange={(v) => set('speed', v)} />}
      </Field>

      <div className="space-y-2 rounded border p-2.5">
        <Field label="Cycle time distribution" unit="s / unit">
          {(ids) => (
            <select
              {...ids}
              className={inputClass}
              value={ct.kind}
              onChange={(e) =>
                dispatch({
                  type: 'updateMachine',
                  id: machine.id,
                  patch: { cycleTime: convertCycleTime(ct, e.target.value) },
                })
              }
            >
              {CYCLE_TIME_KINDS.map((k) => (
                <option key={k} value={k}>
                  {CYCLE_TIME_LABELS[k]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="grid grid-cols-3 gap-2">
          {params.map((p) => (
            <Field key={p} label={PARAM_LABELS[p]}>
              {(ids) => (
                <NumberInput
                  {...ids}
                  aria-invalid={err(`cycleTime.${p}`) ? true : undefined}
                  value={ct[p]}
                  onChange={(v) => set('cycleTime', { ...ct, [p]: v }, `cycleTime.${p}`)}
                />
              )}
            </Field>
          ))}
        </div>
        {cycleError && (
          <p className="border-l-2 border-bottleneck pl-2 text-2xs font-medium">{cycleError}</p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Field label="MTBF" unit="min" error={err('mtbfMin')}>
          {(ids) => (
            <NumberInput {...ids} value={machine.mtbfMin} onChange={(v) => set('mtbfMin', v)} />
          )}
        </Field>
        <Field label="MTTR" unit="min" error={err('mttrMin')}>
          {(ids) => (
            <NumberInput {...ids} value={machine.mttrMin} onChange={(v) => set('mttrMin', v)} />
          )}
        </Field>
      </div>
      <div className="space-y-2 rounded border p-2.5">
        <p className="flex items-baseline justify-between text-2xs font-medium text-muted">
          <span>Changeover</span>
          <span className="font-mono">min</span>
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Same type" error={err('changeover.sameTypeMin')}>
            {(ids) => (
              <NumberInput
                {...ids}
                value={machine.changeover.sameTypeMin}
                onChange={(v) =>
                  set('changeover', { ...machine.changeover, sameTypeMin: v }, 'changeover.same')
                }
              />
            )}
          </Field>
          <Field label="New type" error={err('changeover.crossTypeMin')}>
            {(ids) => (
              <NumberInput
                {...ids}
                value={machine.changeover.crossTypeMin}
                onChange={(v) =>
                  set('changeover', { ...machine.changeover, crossTypeMin: v }, 'changeover.cross')
                }
              />
            )}
          </Field>
        </div>
      </div>
      <Field label="Reject rate" unit="%" error={err('rejectRate')}>
        {(ids) => (
          <NumberInput
            {...ids}
            scale={100}
            value={machine.rejectRate}
            onChange={(v) => set('rejectRate', v)}
          />
        )}
      </Field>
      <NextStep
        doc={doc}
        id={machine.id}
        editable={editable}
        onConnect={onConnect}
        onDisconnectFrom={onDisconnectFrom}
      />
      {node && (
        <p className="font-mono text-2xs text-muted">
          x {node.x} · y {node.y}
        </p>
      )}
      {editable && (
        <Button variant="danger" size="sm" onClick={() => onRemove(machine.id)}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Remove {machine.code}
        </Button>
      )}
    </fieldset>
  );
}

function BufferFields({
  doc,
  buffer,
  index,
  errors,
  editable,
  dispatch,
  onConnect,
  onDisconnectFrom,
  onRemove,
}) {
  const err = (path) => errors.get(`buffers.${index}.${path}`);
  const set = (field, value) =>
    dispatch({
      type: 'updateBuffer',
      id: buffer.id,
      patch: { [field]: value },
      coalesce: `${buffer.id}.${field}`,
    });
  return (
    <fieldset disabled={!editable} className="space-y-3" aria-label={`${buffer.name} parameters`}>
      <Field label="Name" error={err('name')}>
        {(ids) => (
          <input
            {...ids}
            className={inputClass}
            value={buffer.name}
            onChange={(e) => set('name', e.target.value)}
          />
        )}
      </Field>
      <Field label="Capacity" unit="units" error={err('capacity')}>
        {(ids) => (
          <NumberInput {...ids} value={buffer.capacity} onChange={(v) => set('capacity', v)} />
        )}
      </Field>
      <NextStep
        doc={doc}
        id={buffer.id}
        editable={editable}
        onConnect={onConnect}
        onDisconnectFrom={onDisconnectFrom}
      />
      {editable && (
        <Button variant="danger" size="sm" onClick={() => onRemove(buffer.id)}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Remove buffer
        </Button>
      )}
    </fieldset>
  );
}

function LineFields({ doc, errors, editable, dispatch, onAutoConnect }) {
  const flow = orderFlow(doc.layout);
  return (
    <div className="space-y-3">
      <fieldset disabled={!editable} className="space-y-3" aria-label="Line details">
        <Field label="Line name" error={errors.get('name')}>
          {(ids) => (
            <input
              {...ids}
              className={inputClass}
              value={doc.name}
              onChange={(e) =>
                dispatch({
                  type: 'updateLine',
                  patch: { name: e.target.value },
                  coalesce: 'line.name',
                })
              }
            />
          )}
        </Field>
        <Field label="Description" error={errors.get('description')}>
          {(ids) => (
            <textarea
              {...ids}
              rows={3}
              className={`${inputClass} h-auto py-2`}
              value={doc.description}
              onChange={(e) =>
                dispatch({
                  type: 'updateLine',
                  patch: { description: e.target.value },
                  coalesce: 'line.description',
                })
              }
            />
          )}
        </Field>
      </fieldset>
      <div>
        <h3 className="mb-1.5 text-2xs font-medium uppercase tracking-wider text-muted">
          Flow ({doc.machines.length} machines, {doc.buffers.length} buffers)
        </h3>
        {flow.length === 0 ? (
          <p className="text-sm text-muted">Empty. Add machines from the palette.</p>
        ) : (
          <ol className="space-y-1" aria-label="Flow order">
            {flow.map((id, i) => {
              const fed = doc.layout.edges.some((e) => e.to === id);
              return (
                <li key={id} className="flex items-center gap-2 text-sm">
                  <span className="w-5 text-right font-mono text-2xs text-muted">{i + 1}</span>
                  <span className={fed || i === 0 ? '' : 'text-muted'}>{nodeLabel(doc, id)}</span>
                  {i > 0 && !fed && <span className="text-2xs text-muted">(not connected)</span>}
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {editable && doc.layout.nodes.length > 1 && (
        <Button variant="secondary" size="sm" onClick={onAutoConnect}>
          <Workflow className="h-4 w-4" aria-hidden="true" />
          Connect left to right
        </Button>
      )}
    </div>
  );
}

/** Side panel: parameters of the selected machine or buffer, or the line itself. */
export function Inspector({
  doc,
  selection,
  errors,
  editable,
  dispatch,
  onConnect,
  onDisconnectFrom,
  onRemove,
  onAutoConnect,
}) {
  const mIndex = doc.machines.findIndex((m) => m.id === selection);
  const bIndex = doc.buffers.findIndex((b) => b.id === selection);
  const shared = { doc, errors, editable, dispatch, onConnect, onDisconnectFrom, onRemove };
  let title = 'Line';
  let body = (
    <LineFields
      doc={doc}
      errors={errors}
      editable={editable}
      dispatch={dispatch}
      onAutoConnect={onAutoConnect}
    />
  );
  if (mIndex >= 0) {
    const machine = doc.machines[mIndex];
    title = `${machine.code} · ${MACHINE_TYPE_LABELS[machine.type] ?? 'Machine'}`;
    body = <MachineFields key={machine.id} machine={machine} index={mIndex} {...shared} />;
  } else if (bIndex >= 0) {
    title = 'Buffer';
    body = (
      <BufferFields
        key={doc.buffers[bIndex].id}
        buffer={doc.buffers[bIndex]}
        index={bIndex}
        {...shared}
      />
    );
  }
  return (
    <aside
      aria-label="Inspector"
      className="flex w-80 shrink-0 flex-col overflow-hidden rounded-md border bg-surface"
    >
      <header className="border-b px-4 py-3">
        <h2 className="text-sm font-medium">{title}</h2>
        {!editable && <p className="text-2xs text-muted">Read-only</p>}
      </header>
      <div className="flex-1 overflow-y-auto p-4">{body}</div>
    </aside>
  );
}
