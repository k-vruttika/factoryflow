import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CloudOff, Languages, RefreshCw, ShieldCheck, Wifi } from 'lucide-react';
import { PERMISSIONS, QC_REJECT_LIMIT, decideResult, evaluateUnit } from '@factoryflow/shared';
import { Badge, Button, EmptyState, ErrorState, Panel, Skeleton, useToast } from '../components/ui';
import { useCan } from '../auth/hooks.js';
import { cn } from '../lib/cn.js';
import { errorMessage } from '../store/api.js';
import { useListLinesInfiniteQuery } from '../store/factoryApi.js';
import {
  useGetQcBatchesQuery,
  useListInspectionsQuery,
  useReleaseHoldMutation,
} from '../store/qcApi.js';
import { useQcLanguage } from '../features/qc/i18n.js';
import { useQcSync } from '../features/qc/useQcSync.js';
import { LinePicker } from '../features/twin/pickers.jsx';
import { inputClass } from '../features/line-designer/parts.jsx';
import { PageTitle } from '../layout/PageTitle.jsx';

const RESULT_TONE = { pass: 'good', rework: 'rework', scrap: 'bottleneck' };
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const newClientId = () =>
  globalThis.crypto?.randomUUID?.() ??
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

/** Starting values for a unit: measurements in the middle of their range, every check passed. */
function defaults(product) {
  const l = product?.qcLimits ?? {};
  const mid = (a, b) => Math.round(((a + b) / 2) * 10) / 10;
  const out = {};
  for (const c of product?.checks ?? []) {
    if (c.key === 'fillMl') out.fillMl = mid(l.fillMinMl, l.fillMaxMl);
    else if (c.key === 'weightG') out.weightG = mid(l.weightMinG, l.weightMaxG);
    else if (c.key === 'labelOffsetMm') out.labelOffsetMm = 0;
    else out[c.key] = true;
  }
  return out;
}

function rangeText(product, key, t) {
  const l = product.qcLimits;
  if (key === 'fillMl') return `${t('range')} ${l.fillMinMl}–${l.fillMaxMl} ml`;
  if (key === 'weightG') return `${t('range')} ${l.weightMinG}–${l.weightMaxG} g`;
  if (key === 'labelOffsetMm') return `${t('max')} ${l.labelOffsetMaxMm} mm`;
  return null;
}

/** The next free unit id, U-0001 style, from the ids already used in this batch. */
function nextUnitId(history) {
  const max = history.reduce((m, h) => {
    const n = /^U-(\d+)$/.exec(h.unitId)?.[1];
    return n ? Math.max(m, Number(n)) : m;
  }, 0);
  return `U-${String(max + 1).padStart(4, '0')}`;
}

function InspectionForm({ batch, product, history, t, onRecord, recording, preset }) {
  const [unitId, setUnitId] = useState(() => nextUnitId(history));
  // While the inspector has not typed or picked a unit, the suggestion follows the history
  // (it arrives after the form opens, and grows as units are recorded here or elsewhere).
  const [chosen, setChosen] = useState(false);
  const suggestion = nextUnitId(history);
  useEffect(() => {
    if (!chosen) setUnitId(suggestion);
  }, [chosen, suggestion]);
  const [values, setValues] = useState(() => defaults(product));
  useEffect(() => {
    setValues(defaults(product));
  }, [product]);
  // A unit picked from the re-inspect list.
  useEffect(() => {
    if (preset) {
      setUnitId(preset.unitId);
      setChosen(true);
    }
  }, [preset]);

  const fails = history.filter((h) => h.unitId === unitId && h.result === 'rework').length;
  const done = history.find((h) => h.unitId === unitId && h.result !== 'rework');
  const { ok, failed } = evaluateUnit(product, values);
  const verdict = decideResult(ok, fails);
  const verdictText = { pass: t('willPass'), rework: t('willRework'), scrap: t('willScrap') }[
    verdict
  ];

  async function submit(e) {
    e.preventDefault();
    const sent = await onRecord({ unitId: unitId.trim(), values });
    if (sent) {
      setUnitId(nextUnitId([...history, { unitId: unitId.trim() }]));
      setChosen(false);
      setValues(defaults(product));
    }
  }

  return (
    <form onSubmit={submit} aria-label="Inspection" className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="qc-unit" className="block text-sm font-medium">
          {t('unit')}
        </label>
        <input
          id="qc-unit"
          className={cn(inputClass, 'h-12 font-mono text-lg')}
          value={unitId}
          onChange={(e) => {
            setUnitId(e.target.value);
            setChosen(true);
          }}
          required
          maxLength={40}
          aria-describedby="qc-unit-hint"
        />
        <span id="qc-unit-hint" className="block text-2xs text-muted">
          {done
            ? `${unitId}: ${done.result}`
            : fails
              ? `${unitId}: re-inspection (attempt ${fails + 1})`
              : `${batch.code}`}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {product.checks
          .filter((c) => c.kind === 'measure')
          .map((c) => (
            <div key={c.key} className="space-y-1.5">
              <label htmlFor={`qc-${c.key}`} className="block text-sm font-medium">
                {t(c.key)} <span className="text-muted">({c.unit})</span>
              </label>
              <input
                id={`qc-${c.key}`}
                aria-describedby={`qc-${c.key}-hint`}
                type="number"
                step="0.1"
                inputMode="decimal"
                className={cn(
                  inputClass,
                  'h-12 font-mono text-lg',
                  failed.includes(c.key) && 'border-bottleneck',
                )}
                value={values[c.key] ?? ''}
                onChange={(e) =>
                  setValues((v) => ({
                    ...v,
                    [c.key]: e.target.value === '' ? undefined : Number(e.target.value),
                  }))
                }
                aria-invalid={failed.includes(c.key) || undefined}
              />
              <span id={`qc-${c.key}-hint`} className="block text-2xs text-muted">
                {rangeText(product, c.key, t)}
              </span>
            </div>
          ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        {product.checks
          .filter((c) => c.kind === 'flag')
          .map((c) => (
            <fieldset key={c.key} className="space-y-1.5">
              <legend className="text-sm font-medium">{t(c.key)}</legend>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t(c.key)}>
                {[true, false].map((v) => (
                  <button
                    key={String(v)}
                    type="button"
                    role="radio"
                    aria-checked={values[c.key] === v}
                    onClick={() => setValues((x) => ({ ...x, [c.key]: v }))}
                    className={cn(
                      'h-12 rounded border text-base font-medium transition-colors',
                      values[c.key] === v
                        ? v
                          ? 'border-good bg-good/20'
                          : 'border-bottleneck bg-bottleneck/20'
                        : 'text-muted hover:bg-surface2',
                    )}
                  >
                    {v ? t('pass') : t('fail')}
                  </button>
                ))}
              </div>
            </fieldset>
          ))}
      </div>

      <div
        role="status"
        className={cn(
          'rounded border px-3 py-2 text-base font-medium',
          verdict === 'pass' && 'border-good/60 bg-good/10',
          verdict === 'rework' && 'border-cause-rework/60 bg-cause-rework/10',
          verdict === 'scrap' && 'border-bottleneck/60 bg-bottleneck/10',
        )}
      >
        {verdictText}
        {failed.length > 0 && (
          <span className="text-sm text-muted"> ({failed.map((k) => t(k)).join(', ')})</span>
        )}
      </div>

      <Button
        type="submit"
        className="h-14 w-full text-lg"
        loading={recording}
        disabled={Boolean(done)}
      >
        {t('record')}
      </Button>
    </form>
  );
}

function Summary({ item, t, onRelease, canRelease, releasing }) {
  const { batch, rejectRate } = item;
  const qc = batch.qc;
  const over = rejectRate > QC_REJECT_LIMIT;
  return (
    <div className="space-y-3">
      {qc.hold && (
        <div
          role="alert"
          className="space-y-2 rounded border border-bottleneck bg-bottleneck/10 p-3 text-sm"
        >
          <p className="font-medium">{t('hold')}</p>
          <p className="text-2xs text-muted">
            {pct(qc.holdRate ?? rejectRate)} &gt; {pct(QC_REJECT_LIMIT)}
          </p>
          {canRelease && (
            <Button size="sm" variant="secondary" onClick={onRelease} loading={releasing}>
              {t('releaseHold')}
            </Button>
          )}
        </div>
      )}
      <div>
        <div className="mb-1 flex items-baseline justify-between text-sm">
          <span>{t('rejectRate')}</span>
          <span className={cn('font-mono', over && 'text-bottleneck')}>
            {pct(rejectRate)}{' '}
            <span className="text-2xs text-muted">
              ({t('limit')} {pct(QC_REJECT_LIMIT)})
            </span>
          </span>
        </div>
        <div
          role="meter"
          aria-label={t('rejectRate')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(rejectRate * 1000) / 10}
          className="relative h-3 overflow-hidden rounded-sm border bg-bg"
        >
          <span
            className={cn('absolute inset-y-0 left-0', over ? 'bg-bottleneck/70' : 'bg-good/60')}
            style={{ width: `${Math.min(100, (rejectRate / (QC_REJECT_LIMIT * 4)) * 100)}%` }}
          />
          <span aria-hidden="true" className="absolute inset-y-0 left-1/4 w-0.5 bg-text" />
        </div>
      </div>
      <dl className="grid grid-cols-4 gap-2 text-center">
        {[
          ['inspected', qc.inspected],
          ['passed', qc.passed],
          ['reworked', qc.reworked],
          ['scrapped', qc.scrapped],
        ].map(([k, v]) => (
          <div key={k} className="rounded border p-2">
            <dt className="text-2xs text-muted">{t(k)}</dt>
            <dd className="font-mono text-lg">{v.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** /qc-station: inspect units of a batch; works offline and syncs later (module 15). */
export default function QcStation() {
  const { toast } = useToast();
  const { t, toggle } = useQcLanguage();
  const canRelease = useCan(PERMISSIONS.MANAGE_ORDERS);
  const [params, setParams] = useSearchParams();
  const lines = useListLinesInfiniteQuery({ limit: 50 });
  const lineList = lines.data?.pages.flatMap((p) => p.data) ?? [];
  const lineId = params.get('line') || lineList[0]?.id || '';
  const batches = useGetQcBatchesQuery({ lineId }, { skip: !lineId });
  const list = useMemo(() => batches.data ?? [], [batches.data]);
  const batchId =
    params.get('batch') ||
    list.find((b) => b.batch.status === 'planned')?.batch.id ||
    list[0]?.batch.id;
  const item = list.find((b) => b.batch.id === batchId);
  const sync = useQcSync();
  const inspections = useListInspectionsQuery({ batchId, limit: 100 }, { skip: !batchId });
  const [recording, setRecording] = useState(false);
  const [preset, setPreset] = useState(null);
  const [release, releaseState] = useReleaseHoldMutation();

  // Everything known for this batch: synced inspections, then those waiting in the queue
  // (judged locally, so a unit's second fail is shown as scrap before it syncs).
  const history = useMemo(() => {
    const synced = [...(inspections.data ?? [])].reverse();
    const out = [...synced];
    for (const q of sync.queue.filter((x) => x.batchId === batchId)) {
      const fails = out.filter((h) => h.unitId === q.unitId && h.result === 'rework').length;
      const { ok } = evaluateUnit(item?.product, q.values);
      out.push({ ...q, result: decideResult(ok, fails), queued: true });
    }
    return out;
  }, [inspections.data, sync.queue, batchId, item?.product]);
  const toReinspect = useMemo(() => {
    const last = new Map();
    for (const h of history) last.set(h.unitId, h.result);
    return [...last].filter(([, r]) => r === 'rework').map(([u]) => u);
  }, [history]);

  async function onRecord({ unitId, values }) {
    setRecording(true);
    try {
      const input = {
        clientId: newClientId(),
        batchId,
        unitId,
        values,
        inspectedAt: new Date().toISOString(),
        notes: '',
      };
      const r = await sync.record(input);
      if (r.status === 'sent') {
        toast({
          title: `${unitId}: ${r.inspection.result}`,
          tone:
            r.inspection.result === 'pass'
              ? 'good'
              : r.inspection.result === 'scrap'
                ? 'alert'
                : 'neutral',
        });
        return true;
      }
      if (r.status === 'queued') {
        toast({ title: `${unitId}: ${t('offline')}`, description: `1 ${t('queued')}` });
        return true;
      }
      toast({ title: `${unitId}`, description: errorMessage(r.error), tone: 'alert' });
      return false;
    } finally {
      setRecording(false);
    }
  }

  const header = (
    <header className="flex flex-wrap items-center gap-3">
      <PageTitle pageId="qc-station">{t('title')}</PageTitle>
      <Badge tone={sync.online ? 'good' : 'bottleneck'} className="gap-1.5" role="status">
        {sync.online ? (
          <Wifi className="h-3 w-3" aria-hidden="true" />
        ) : (
          <CloudOff className="h-3 w-3" aria-hidden="true" />
        )}
        {sync.online ? t('online') : t('offline')}
      </Badge>
      {sync.queue.length > 0 && (
        <span className="flex items-center gap-2 text-sm">
          <span className="font-mono">{sync.queue.length}</span> {t('queued')}
          <Button
            size="sm"
            variant="secondary"
            onClick={sync.syncNow}
            loading={sync.syncing}
            disabled={!sync.online}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            {t('syncNow')}
          </Button>
        </span>
      )}
      <Button variant="ghost" size="sm" className="ml-auto" onClick={toggle}>
        <Languages className="h-4 w-4" aria-hidden="true" />
        {t('language')}
      </Button>
    </header>
  );

  return (
    <div className="space-y-4">
      {header}
      {sync.rejected.length > 0 && (
        <div role="alert" className="rounded border border-bottleneck bg-bottleneck/10 p-3 text-sm">
          <ul className="space-y-1">
            {sync.rejected.map((r) => (
              <li key={r.clientId}>
                <span className="font-mono">{r.unitId}</span>: {r.error}
              </li>
            ))}
          </ul>
          <Button size="sm" variant="ghost" className="mt-2" onClick={sync.dismissRejected}>
            OK
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <LinePicker
          lines={lineList}
          value={lineId}
          onChange={(line) => setParams({ line }, { replace: true })}
        />
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">{t('batch')}</span>
          <select
            className={cn(inputClass, 'h-10 w-[32rem]')}
            value={batchId ?? ''}
            onChange={(e) => setParams({ line: lineId, batch: e.target.value }, { replace: true })}
            disabled={list.length === 0}
          >
            {list.map((b) => (
              <option key={b.batch.id} value={b.batch.id}>
                {b.batch.code} · {b.batch.productName} · {b.batch.quantity.toLocaleString()}
                {b.batch.status === 'done' ? ' · done' : ''}
                {b.batch.qc.hold ? ' · QC hold' : ''}
              </option>
            ))}
          </select>
        </label>
        {batchId && (
          <Link to={`/trace/${batchId}`} className="text-sm underline">
            {t('trace')}
          </Link>
        )}
      </div>

      {batches.isLoading || lines.isLoading ? (
        <Skeleton label="Loading batches" className="h-96" />
      ) : batches.error && list.length === 0 ? (
        <Panel>
          <ErrorState
            title="Could not load the batches"
            message={errorMessage(batches.error)}
            onRetry={batches.refetch}
          />
        </Panel>
      ) : !item ? (
        <Panel>
          <EmptyState
            icon={ShieldCheck}
            title="No batches to inspect"
            description="Schedule an order on this line (Orders and Schedule); its batch appears here."
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_24rem] items-start gap-4">
          <Panel title={`${item.batch.code} · ${item.product.name}`} subtitle={item.product.sku}>
            <InspectionForm
              key={batchId}
              batch={item.batch}
              product={item.product}
              history={history}
              t={t}
              onRecord={onRecord}
              recording={recording}
              preset={preset}
            />
          </Panel>
          <div className="space-y-4">
            <Panel title={t('rejectRate')}>
              <Summary
                item={item}
                t={t}
                canRelease={canRelease}
                releasing={releaseState.isLoading}
                onRelease={async () => {
                  const r = await release(batchId);
                  if (r.error) toast({ title: errorMessage(r.error), tone: 'alert' });
                }}
              />
            </Panel>
            {toReinspect.length > 0 && (
              <Panel title={t('reinspect')}>
                <ul className="flex flex-wrap gap-2">
                  {toReinspect.map((u) => (
                    <li key={u}>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="font-mono"
                        onClick={() => setPreset({ unitId: u })}
                      >
                        {u}
                      </Button>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            <Panel title={t('recent')}>
              {history.length === 0 ? (
                <p className="text-sm text-muted">{t('noneYet')}</p>
              ) : (
                <ol className="space-y-1.5" aria-label={t('recent')}>
                  {[...history]
                    .reverse()
                    .slice(0, 10)
                    .map((h) => (
                      <li key={h.clientId ?? h.id} className="flex items-center gap-2 text-sm">
                        <span className="font-mono">{h.unitId}</span>
                        <Badge tone={RESULT_TONE[h.result]}>{h.result}</Badge>
                        {h.queued && <Badge>{t('queued')}</Badge>}
                      </li>
                    ))}
                </ol>
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
