import { useEffect, useMemo, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router-dom';
import { skipToken } from '@reduxjs/toolkit/query';
import { ArrowDown, ArrowUp, Copy, GitBranch, Play, Plus, Save, Trash2 } from 'lucide-react';
import {
  MACHINE_TYPE_LABELS,
  PRODUCT_TYPE_LABELS,
  PRODUCT_TYPE_VALUES,
  SIM_LIMITS,
  diffScenarioConfigs,
  formatCycleTime,
  updateScenarioSchema,
} from '@factoryflow/shared';
import {
  Badge,
  Button,
  ButtonLink,
  ErrorState,
  IconButton,
  Modal,
  Panel,
  Skeleton,
  useToast,
} from '../../components/ui';
import { Field, NumberInput, inputClass } from '../../features/line-designer/parts.jsx';
import { SimNav } from '../../features/simulations/parts.jsx';
import { formatDateTime } from '../../lib/format.js';
import { cn } from '../../lib/cn.js';
import { errorMessage } from '../../store/api.js';
import { useListProductsInfiniteQuery } from '../../store/factoryApi.js';
import {
  useCloneScenarioMutation,
  useCreateScenarioMutation,
  useGetScenarioQuery,
  useListScenariosQuery,
  useUpdateScenarioMutation,
} from '../../store/simulationApi.js';
import { FormError } from '../auth/AuthLayout.jsx';

const draftOf = (s) =>
  structuredClone({ name: s.name, description: s.description, config: s.config });

/** Zod issues of the draft, keyed by dotted path ("config.stations.1.speed"). */
function validate(version, draft) {
  const res = updateScenarioSchema.safeParse({ version, ...draft });
  const errors = new Map();
  if (!res.success) {
    for (const issue of res.error.issues) {
      const key = issue.path.join('.');
      if (!errors.has(key)) errors.set(key, issue.message);
    }
  }
  return errors;
}

const cellInput = 'h-8 w-20 px-2 text-right';

/** Editable numeric cell. `scale` 100 shows a fraction as a percentage. */
function NumCell({ label, value, onChange, error, scale, className }) {
  return (
    <td className="px-2 py-1.5">
      <NumberInput
        aria-label={label}
        aria-invalid={error ? true : undefined}
        title={error}
        value={value}
        scale={scale}
        onChange={onChange}
        className={cn(cellInput, className)}
      />
    </td>
  );
}

function StationsTable({ config, update, errors }) {
  const setStation = (i, patch) =>
    update((c) => {
      c.stations[i] = { ...c.stations[i], ...patch };
    });
  const err = (i, path) => errors.get(`config.stations.${i}.${path}`);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">Machines in flow order</caption>
        <thead className="border-b text-left text-2xs uppercase tracking-wide text-muted">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              Machine
            </th>
            <th scope="col" className="px-2 py-2 text-right font-medium">
              Buffer in front
            </th>
            <th scope="col" className="px-2 py-2 text-right font-medium">
              Speed /min
            </th>
            <th scope="col" className="px-2 py-2 font-medium">
              Cycle time (s)
            </th>
            <th scope="col" className="px-2 py-2 text-right font-medium">
              MTBF min
            </th>
            <th scope="col" className="px-2 py-2 text-right font-medium">
              MTTR min
            </th>
            <th scope="col" className="px-2 py-2 text-right font-medium">
              Reject %
            </th>
            <th scope="col" className="px-2 py-2 text-right font-medium">
              Changeover same / cross min
            </th>
          </tr>
        </thead>
        <tbody>
          {config.stations.map((s, i) => {
            const name = `${s.code} ${s.name}`;
            const rowErrors = [...errors.entries()].filter(([k]) =>
              k.startsWith(`config.stations.${i}.`),
            );
            return (
              <tr key={s.id} className="border-b last:border-0">
                <th scope="row" className="px-4 py-1.5 text-left font-normal">
                  <span className="font-mono">{s.code}</span> {s.name}
                  <span className="block text-2xs text-muted">
                    {MACHINE_TYPE_LABELS[s.type]}
                    {s.bufferName ? ` · after ${s.bufferName}` : ''}
                  </span>
                  {rowErrors.length > 0 && (
                    <span className="mt-1 block border-l-2 border-bottleneck pl-2 text-2xs font-medium">
                      {rowErrors[0][1]}
                    </span>
                  )}
                </th>
                <NumCell
                  label={`${name} buffer capacity`}
                  value={s.bufferCapacity}
                  error={err(i, 'bufferCapacity')}
                  onChange={(v) => setStation(i, { bufferCapacity: v })}
                />
                <NumCell
                  label={`${name} speed`}
                  value={s.speed}
                  error={err(i, 'speed')}
                  onChange={(v) => setStation(i, { speed: v })}
                />
                <td
                  className="px-2 py-1.5 font-mono text-2xs text-muted"
                  title="Set in the Line Designer"
                >
                  {formatCycleTime(s.cycleTime)}
                </td>
                <NumCell
                  label={`${name} MTBF`}
                  value={s.mtbfMin}
                  error={err(i, 'mtbfMin')}
                  onChange={(v) => setStation(i, { mtbfMin: v })}
                />
                <NumCell
                  label={`${name} MTTR`}
                  value={s.mttrMin}
                  error={err(i, 'mttrMin')}
                  onChange={(v) => setStation(i, { mttrMin: v })}
                />
                <NumCell
                  label={`${name} reject rate in percent`}
                  value={s.rejectRate}
                  scale={100}
                  error={err(i, 'rejectRate')}
                  onChange={(v) => setStation(i, { rejectRate: v })}
                />
                <td className="px-2 py-1.5">
                  <div className="flex justify-end gap-1">
                    <NumberInput
                      aria-label={`${name} changeover minutes, same product type`}
                      aria-invalid={err(i, 'changeover.sameTypeMin') ? true : undefined}
                      value={s.changeover.sameTypeMin}
                      onChange={(v) =>
                        setStation(i, { changeover: { ...s.changeover, sameTypeMin: v } })
                      }
                      className="h-8 w-16 px-2 text-right"
                    />
                    <NumberInput
                      aria-label={`${name} changeover minutes, other product type`}
                      aria-invalid={err(i, 'changeover.crossTypeMin') ? true : undefined}
                      value={s.changeover.crossTypeMin}
                      onChange={(v) =>
                        setStation(i, { changeover: { ...s.changeover, crossTypeMin: v } })
                      }
                      className="h-8 w-16 px-2 text-right"
                    />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function BatchesEditor({ config, update, errors }) {
  const products = useListProductsInfiniteQuery({ limit: 100 });
  const options = products.data?.pages.flatMap((p) => p.data) ?? [];
  const batches = config.batches;
  const move = (i, d) =>
    update((c) => {
      const [b] = c.batches.splice(i, 1);
      c.batches.splice(i + d, 0, b);
    });
  const setBatch = (i, patch) =>
    update((c) => {
      c.batches[i] = { ...c.batches[i], ...patch };
    });
  const pickProduct = (i, productId) => {
    const p = options.find((o) => o.id === productId);
    setBatch(i, p ? { productId: p.id, name: p.name, productType: p.type } : { productId: null });
  };
  return (
    <div className="space-y-2">
      {batches.length === 0 && (
        <p className="text-2xs text-muted">
          No batches: one product with unlimited supply, so there are no changeovers.
        </p>
      )}
      {batches.length > 0 && (
        <ol className="space-y-2" aria-label="Batches in production order">
          {batches.map((b, i) => (
            <li
              key={i}
              className="grid grid-cols-[1.5rem_minmax(0,1fr)_8rem_7rem_auto] items-end gap-2"
            >
              <span className="pb-2 font-mono text-2xs text-muted">{i + 1}.</span>
              <Field label="Product" error={errors.get(`config.batches.${i}.name`)}>
                {(ids) => (
                  <select
                    {...ids}
                    value={b.productId ?? ''}
                    onChange={(e) => pickProduct(i, e.target.value)}
                    className={inputClass}
                  >
                    {!b.productId && <option value="">{b.name || 'Pick a product'}</option>}
                    {options.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Type">
                {(ids) => (
                  <select
                    {...ids}
                    value={b.productType}
                    disabled={Boolean(b.productId)}
                    onChange={(e) => setBatch(i, { productType: e.target.value })}
                    className={inputClass}
                  >
                    {PRODUCT_TYPE_VALUES.map((t) => (
                      <option key={t} value={t}>
                        {PRODUCT_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Quantity" error={errors.get(`config.batches.${i}.quantity`)}>
                {(ids) => (
                  <NumberInput
                    {...ids}
                    value={b.quantity}
                    onChange={(v) => setBatch(i, { quantity: v })}
                  />
                )}
              </Field>
              <div className="flex gap-1 pb-0.5">
                <IconButton
                  label={`Move batch ${i + 1} up`}
                  size="sm"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </IconButton>
                <IconButton
                  label={`Move batch ${i + 1} down`}
                  size="sm"
                  disabled={i === batches.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </IconButton>
                <IconButton
                  label={`Remove batch ${i + 1}`}
                  size="sm"
                  onClick={() => update((c) => void c.batches.splice(i, 1))}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </IconButton>
              </div>
            </li>
          ))}
        </ol>
      )}
      <Button
        variant="secondary"
        size="sm"
        disabled={batches.length >= SIM_LIMITS.maxBatches}
        onClick={() =>
          update((c) => {
            const p = options[0];
            c.batches.push({
              productId: p?.id ?? null,
              name: p?.name ?? 'Product',
              productType: p?.type ?? 'liquid',
              quantity: 1000,
            });
          })
        }
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add batch
      </Button>
    </div>
  );
}

function ReworkEditor({ config, update, errors }) {
  const stations = config.stations;
  const indexOf = (id) => stations.findIndex((s) => s.id === id);
  const label = (s) => `${s.code} ${s.name}`;
  const setRoute = (i, patch) =>
    update((c) => {
      c.rework[i] = { ...c.rework[i], ...patch };
    });
  return (
    <div className="space-y-2">
      {config.rework.length === 0 && (
        <p className="text-2xs text-muted">No rework routes: every reject is scrapped.</p>
      )}
      {config.rework.map((r, i) => (
        <div
          key={i}
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_4.5rem_auto] items-end gap-2"
        >
          <Field label="Rejects at" error={errors.get(`config.rework.${i}.fromId`)}>
            {(ids) => (
              <select
                {...ids}
                value={r.fromId}
                onChange={(e) => setRoute(i, { fromId: e.target.value })}
                className={inputClass}
              >
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {label(s)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Go back to" error={errors.get(`config.rework.${i}.toId`)}>
            {(ids) => (
              <select
                {...ids}
                value={r.toId}
                onChange={(e) => setRoute(i, { toId: e.target.value })}
                className={inputClass}
              >
                {stations.slice(0, indexOf(r.fromId) + 1).map((s) => (
                  <option key={s.id} value={s.id}>
                    {label(s)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Max reworks" error={errors.get(`config.rework.${i}.maxAttempts`)}>
            {(ids) => (
              <NumberInput
                {...ids}
                value={r.maxAttempts}
                onChange={(v) => setRoute(i, { maxAttempts: v })}
              />
            )}
          </Field>
          <IconButton
            label={`Remove rework route ${i + 1}`}
            size="sm"
            onClick={() => update((c) => void c.rework.splice(i, 1))}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        </div>
      ))}
      <Button
        variant="secondary"
        size="sm"
        disabled={stations.length < 1}
        onClick={() =>
          update((c) => {
            const from = c.stations.at(-1);
            const to = c.stations.at(-2) ?? from;
            c.rework.push({ fromId: from.id, toId: to.id, maxAttempts: 1 });
          })
        }
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add rework route
      </Button>
    </div>
  );
}

function VersionHistory({ scenario, family }) {
  const byId = new Map(family.map((s) => [s.id, s]));
  const ancestors = [];
  for (let p = byId.get(scenario.parentId); p && ancestors.length < 20; p = byId.get(p.parentId)) {
    ancestors.unshift(p);
  }
  const children = family.filter((s) => s.parentId === scenario.id);
  const parent = byId.get(scenario.parentId);
  const vsParent = parent ? diffScenarioConfigs(parent.config, scenario.config) : [];
  const link = (s) => (
    <Link to={`/simulation-runs/scenarios/${s.id}`} className="underline-offset-2 hover:underline">
      {s.name}
    </Link>
  );
  return (
    <div className="space-y-5 text-sm">
      <section aria-label="Version tree">
        <h3 className="mb-2 text-2xs font-medium uppercase tracking-wider text-muted">
          Version tree
        </h3>
        <ol className="space-y-1">
          {ancestors.map((s, i) => (
            <li key={s.id} style={{ paddingLeft: `${i}rem` }} className="text-muted">
              {link(s)} <span className="font-mono text-2xs">v{s.version}</span>
            </li>
          ))}
          <li
            style={{ paddingLeft: `${ancestors.length}rem` }}
            className="font-medium"
            aria-current="page"
          >
            <GitBranch className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
            {scenario.name}{' '}
            <span className="font-mono text-2xs text-muted">v{scenario.version}</span>
          </li>
          {children.map((s) => (
            <li
              key={s.id}
              style={{ paddingLeft: `${ancestors.length + 1}rem` }}
              className="text-muted"
            >
              {link(s)} <span className="font-mono text-2xs">v{s.version}</span>
            </li>
          ))}
        </ol>
        {scenario.parentId && !parent && (
          <p className="mt-1 text-2xs text-muted">Cloned from a scenario that was deleted.</p>
        )}
      </section>
      {parent && (
        <section aria-label="Changes against the parent">
          <h3 className="mb-2 text-2xs font-medium uppercase tracking-wider text-muted">
            Changes against {parent.name}
          </h3>
          {vsParent.length === 0 ? (
            <p className="text-2xs text-muted">Same configuration as its parent.</p>
          ) : (
            <ul className="space-y-1 text-2xs">
              {vsParent.map((d) => (
                <li key={d.path}>
                  <span className="font-medium">{d.label}</span>{' '}
                  <span className="font-mono text-muted">
                    {d.before} → <span className="text-text">{d.after}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section aria-label="Edit history">
        <h3 className="mb-2 text-2xs font-medium uppercase tracking-wider text-muted">
          Edit history
        </h3>
        <ol className="space-y-3">
          {[...scenario.history].reverse().map((h) => (
            <li key={`${h.version}-${h.at}`} className="border-l-2 pl-3">
              <p className="flex flex-wrap items-center gap-2">
                <Badge mono>v{h.version}</Badge>
                <span className="text-2xs text-muted">
                  {h.action === 'update' ? 'Saved' : h.action === 'clone' ? 'Cloned' : 'Created'}
                  {h.by ? ` by ${h.by.name}` : ''}
                </span>
              </p>
              <p className="mt-0.5 font-mono text-2xs text-muted">{formatDateTime(h.at)}</p>
              {h.changes.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-2xs">
                  {h.changes.slice(0, 8).map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                  {h.changes.length > 8 && (
                    <li className="text-muted">and {h.changes.length - 8} more</li>
                  )}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function ConflictModal({ open, current, onReload, onSaveCopy, saving }) {
  return (
    <Modal
      open={open}
      onOpenChange={() => {}}
      title="Someone else saved this scenario"
      description={
        current
          ? `It is now at v${current.version}${current.updatedBy ? `, saved by ${current.updatedBy.name}` : ''}. Your changes were not saved.`
          : 'Your changes were not saved.'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onReload}>
            Reload their version
          </Button>
          <Button loading={saving} onClick={onSaveCopy}>
            Save mine as a new scenario
          </Button>
        </>
      }
    >
      <p className="text-sm text-muted">
        Reloading drops your edits. Saving as a new scenario keeps both.
      </p>
    </Modal>
  );
}

function Editor({ scenario, family }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const original = useMemo(() => draftOf(scenario), [scenario]);
  const [draft, setDraft] = useState(original);
  const [conflict, setConflict] = useState(null);
  const [save, saveState] = useUpdateScenarioMutation();
  const [clone, cloneState] = useCloneScenarioMutation();
  const [createCopy, copyState] = useCreateScenarioMutation();
  const { refetch } = useGetScenarioQuery(scenario.id);

  const dirty = JSON.stringify(draft) !== JSON.stringify(original);
  const errors = useMemo(() => validate(scenario.version, draft), [scenario.version, draft]);
  const pending = diffScenarioConfigs(original.config, draft.config);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !saveState.isLoading && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const update = (fn) =>
    setDraft((d) => {
      const next = structuredClone(d);
      fn(next.config);
      return next;
    });

  async function onSave() {
    const result = await save({ id: scenario.id, version: scenario.version, ...draft });
    if (result.data) {
      toast({
        title: `Saved ${result.data.scenario.name} v${result.data.scenario.version}`,
        tone: 'good',
      });
    } else if (result.error?.status === 409) {
      setConflict({ current: result.error.data?.error?.details?.current ?? null });
    }
  }

  async function onClone() {
    const result = await clone({ id: scenario.id });
    if (result.data) {
      toast({ title: `Cloned as ${result.data.scenario.name}`, tone: 'good' });
      navigate(`/simulation-runs/scenarios/${result.data.scenario.id}`);
    }
  }

  async function onSaveCopy() {
    const result = await createCopy({
      lineId: scenario.lineId,
      name: `${draft.name} (mine)`.slice(0, 80),
      description: draft.description,
      config: draft.config,
    });
    if (result.data) {
      setConflict(null);
      setDraft(original);
      navigate(`/simulation-runs/scenarios/${result.data.scenario.id}`);
    }
  }

  const saveError =
    saveState.error && saveState.error.status !== 409 ? errorMessage(saveState.error) : null;
  const firstError = errors.size ? [...errors.values()][0] : null;
  const config = draft.config;

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold">
              {scenario.name}{' '}
              <span className="font-mono text-base text-muted">v{scenario.version}</span>
            </h1>
            <p className="text-sm text-muted">
              Scenario of {config.line.name} (taken at line v{config.line.version}). Changes here
              never change the line.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span role="status" className="text-2xs text-muted">
              {saveState.isLoading
                ? 'Saving…'
                : dirty
                  ? `${pending.length || 'Unsaved'} change${pending.length === 1 ? '' : 's'} not saved`
                  : 'All changes saved'}
            </span>
            <ButtonLink
              variant="secondary"
              to={`/simulation-runs?scenario=${scenario.id}`}
              title="Runs the saved version"
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              Run
            </ButtonLink>
            <Button
              variant="secondary"
              loading={cloneState.isLoading}
              disabled={dirty}
              title={dirty ? 'Save first: a clone copies the saved version' : undefined}
              onClick={onClone}
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              Clone
            </Button>
            <Button
              loading={saveState.isLoading}
              disabled={!dirty || errors.size > 0}
              onClick={onSave}
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              Save
            </Button>
          </div>
        </div>
        <SimNav />
      </div>
      {firstError && dirty && (
        <p role="alert" className="border-l-2 border-bottleneck pl-2 text-sm font-medium">
          Not saved:{' '}
          {errors.size === 1 ? firstError : `${errors.size} problems, first: ${firstError}`}
        </p>
      )}
      <FormError>{saveError ?? errorMessage(cloneState.error ?? copyState.error)}</FormError>

      <div className="grid grid-cols-[minmax(0,1fr)_20rem] items-start gap-4">
        <div className="space-y-4">
          <Panel title="Details">
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3">
              <Field label="Name" error={errors.get('name')}>
                {(ids) => (
                  <input
                    {...ids}
                    value={draft.name}
                    onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                    className={inputClass}
                  />
                )}
              </Field>
              <Field label="Description" error={errors.get('description')}>
                {(ids) => (
                  <input
                    {...ids}
                    value={draft.description}
                    onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                    className={inputClass}
                  />
                )}
              </Field>
            </div>
          </Panel>
          <Panel
            title="Machines"
            subtitle="In flow order. Speed sets each machine's average rate; the cycle-time distribution (from the line) sets its spread."
            padded={false}
          >
            <StationsTable config={config} update={update} errors={errors} />
          </Panel>
          <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4">
            <Panel title="Supply and breakdowns">
              <div className="space-y-4">
                <fieldset className="space-y-2">
                  <legend className="text-2xs font-medium text-muted">
                    Arrivals at the first machine
                  </legend>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="arrival"
                      checked={config.arrival.kind === 'saturated'}
                      onChange={() => update((c) => void (c.arrival = { kind: 'saturated' }))}
                    />
                    Always available (the line is never short of material)
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="arrival"
                      checked={config.arrival.kind === 'poisson'}
                      onChange={() =>
                        update((c) => void (c.arrival = { kind: 'poisson', ratePerMin: 40 }))
                      }
                    />
                    Random arrivals
                  </label>
                  {config.arrival.kind === 'poisson' && (
                    <Field
                      label="Average arrivals"
                      unit="per min"
                      error={errors.get('config.arrival.ratePerMin')}
                      className="pl-6"
                    >
                      {(ids) => (
                        <NumberInput
                          {...ids}
                          value={config.arrival.ratePerMin}
                          onChange={(v) => update((c) => void (c.arrival.ratePerMin = v))}
                        />
                      )}
                    </Field>
                  )}
                </fieldset>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={config.breakdowns}
                    onChange={(e) => update((c) => void (c.breakdowns = e.target.checked))}
                    className="h-4 w-4"
                  />
                  Breakdowns (from each machine&apos;s MTBF and MTTR)
                </label>
                <Field
                  label="Warm-up left out of the results"
                  unit="min"
                  error={errors.get('config.warmupMin')}
                >
                  {(ids) => (
                    <NumberInput
                      {...ids}
                      value={config.warmupMin}
                      onChange={(v) => update((c) => void (c.warmupMin = v))}
                    />
                  )}
                </Field>
              </div>
            </Panel>
            <Panel
              title="Rework routes"
              subtitle="Where rejects go back to; a reject without a route is scrapped"
            >
              <ReworkEditor config={config} update={update} errors={errors} />
            </Panel>
          </div>
          <Panel
            title="Batches"
            subtitle="Production order. A machine changes over when the product changes."
          >
            <BatchesEditor config={config} update={update} errors={errors} />
          </Panel>
        </div>
        <Panel title="Version history">
          <VersionHistory scenario={scenario} family={family} />
        </Panel>
      </div>

      <ConflictModal
        open={conflict !== null}
        current={conflict?.current}
        saving={copyState.isLoading}
        onReload={() => {
          setConflict(null);
          setDraft(original);
          refetch();
        }}
        onSaveCopy={onSaveCopy}
      />
      <Modal
        open={blocker.state === 'blocked'}
        onOpenChange={(open) => !open && blocker.reset?.()}
        title="Leave without saving?"
        description="Your changes to this scenario are not saved."
        footer={
          <>
            <Button variant="secondary" onClick={() => blocker.reset?.()}>
              Stay
            </Button>
            <Button variant="danger" onClick={() => blocker.proceed?.()}>
              Leave
            </Button>
          </>
        }
      />
    </div>
  );
}

/** /simulation-runs/scenarios/:scenarioId: edit, save, clone and see the version history. */
export default function ScenarioEditor() {
  const { scenarioId } = useParams();
  const { data: scenario, error, isLoading, refetch } = useGetScenarioQuery(scenarioId);
  const family = useListScenariosQuery(scenario ? { lineId: scenario.lineId } : skipToken);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton label="Loading scenario" className="h-10 w-96" />
        <Skeleton label="Loading machines" className="h-72" />
      </div>
    );
  }
  if (error || !scenario) {
    return (
      <Panel>
        <ErrorState
          title="Could not load the scenario"
          message={errorMessage(error)}
          onRetry={refetch}
        />
      </Panel>
    );
  }
  // Keyed by version: a save or a reload starts a fresh draft from the stored scenario.
  return (
    <Editor
      key={`${scenario.id}:${scenario.version}`}
      scenario={scenario}
      family={family.data ?? []}
    />
  );
}
