import { useId, useMemo, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import {
  DOWNTIME_REASONS,
  DOWNTIME_REASON_LABELS,
  REJECT_REASONS,
  REJECT_REASON_LABELS,
  lastFinishedShift,
  shiftOee,
  updateProductionLogSchema,
} from '@factoryflow/shared';
import {
  Button,
  ErrorState,
  Form,
  IconButton,
  Modal,
  SelectField,
  Skeleton,
  TextField,
  TextareaField,
  useToast,
} from '../../components/ui';
import { formatDateTime } from '../../lib/format.js';
import { errorMessage } from '../../store/api.js';
import {
  useCreateProductionLogMutation,
  useGetProductionDraftQuery,
  useUpdateProductionLogMutation,
} from '../../store/analyticsApi.js';
import { useListProductsInfiniteQuery } from '../../store/factoryApi.js';
import { inputClass } from '../line-designer/parts.jsx';
import { int, pct } from './charts.jsx';

const toForm = (src) => ({
  productId: src.productId ?? '',
  totalCount: src.totalCount ?? '',
  goodCount: src.goodCount ?? '',
  downtime: (src.downtime ?? []).map((d) => ({
    reason: d.reason,
    minutes: d.minutes,
    note: d.note ?? '',
    workOrderId: d.workOrderId ?? null,
  })),
  rejects: (src.rejects ?? []).map((r) => ({ reason: r.reason, count: r.count })),
  notes: src.notes ?? '',
});

const pickerField = 'flex flex-col gap-1.5 text-sm font-medium';

const num = (v) => (v === '' || v === null || v === undefined ? 0 : Number(v));

/** The counts form, prefilled from the draft (or the logged shift when correcting it). */
function CountsForm({ draft, onDone }) {
  const { toast } = useToast();
  const existing = draft.existing;
  const products = useListProductsInfiniteQuery({ limit: 100 });
  const productOptions = (products.data?.pages.flatMap((p) => p.data) ?? []).map((p) => ({
    value: p.id,
    label: p.name,
  }));
  const form = useForm({
    // "Not set" is an empty option; the API takes null for it.
    resolver: (values, context, options) =>
      zodResolver(updateProductionLogSchema)(
        { ...values, productId: values.productId || null },
        context,
        options,
      ),
    defaultValues: { version: existing?.version ?? 1, ...toForm(existing ?? draft) },
  });
  const downtime = useFieldArray({ control: form.control, name: 'downtime' });
  const rejects = useFieldArray({ control: form.control, name: 'rejects' });
  const [create, createState] = useCreateProductionLogMutation();
  const [update, updateState] = useUpdateProductionLogMutation();
  const values = useWatch({ control: form.control });
  const preview = shiftOee({
    plannedMin: draft.plannedMin,
    downtimeMin: (values.downtime ?? []).reduce((a, d) => a + num(d.minutes), 0),
    idealRatePerMin: draft.idealRatePerMin,
    totalCount: num(values.totalCount),
    goodCount: num(values.goodCount),
  });
  const serverError = createState.error ?? updateState.error;

  async function submit(v) {
    const body = { ...v, productId: v.productId || null };
    const r = existing
      ? await update({ id: existing.id, ...body })
      : await create({ ...body, lineId: draft.lineId, day: draft.day, shift: draft.shift });
    if (r.data) {
      toast({
        title: `${existing ? 'Corrected' : 'Logged'} ${draft.lineName} shift ${draft.shift} of ${draft.day}`,
        description: `OEE ${pct(r.data.log.oee)}`,
        tone: 'good',
      });
      onDone();
    }
  }

  return (
    <Form form={form} onSubmit={submit} id="shift-log-form" aria-label="Shift output">
      <p className="text-sm text-muted">
        {formatDateTime(draft.start)} to {formatDateTime(draft.end)}: {draft.plannedMin} min
        planned, ideal {draft.idealRatePerMin} units/min (the slowest machine).
        {draft.qc.inspected > 0 &&
          ` QC inspected ${draft.qc.inspected} units in this shift (${draft.qc.rework} rework, ${draft.qc.scrap} scrap).`}
      </p>
      {existing && (
        <p role="status" className="border-l-2 border-border pl-2 text-sm">
          This shift is already logged (OEE {pct(existing.oee)}). Saving corrects it.
        </p>
      )}
      <div className="grid grid-cols-3 gap-3">
        <SelectField
          name="productId"
          label="Product"
          options={productOptions}
          placeholder="Not set"
        />
        <TextField
          name="totalCount"
          label="Units made"
          type="number"
          min="0"
          inputMode="numeric"
          required
        />
        <TextField
          name="goodCount"
          label="Good units"
          type="number"
          min="0"
          inputMode="numeric"
          required
          hint="Passed first time"
        />
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Downtime</legend>
        {downtime.fields.length === 0 && <p className="text-sm text-muted">No stops recorded.</p>}
        {downtime.fields.map((f, i) => (
          <div key={f.id} className="grid grid-cols-[11rem_6rem_1fr_auto] items-end gap-2">
            <SelectField
              name={`downtime.${i}.reason`}
              label={`Stop ${i + 1} reason`}
              options={DOWNTIME_REASONS.map((r) => ({
                value: r,
                label: DOWNTIME_REASON_LABELS[r],
              }))}
            />
            <TextField name={`downtime.${i}.minutes`} label="Minutes" type="number" min="1" />
            <TextField name={`downtime.${i}.note`} label="Note" />
            <IconButton
              label={`Remove stop ${i + 1}`}
              onClick={() => downtime.remove(i)}
              className="mb-0.5"
            >
              <Trash2 className="h-4 w-4" />
            </IconButton>
          </div>
        ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() =>
            downtime.append({ reason: 'minorStop', minutes: '', note: '', workOrderId: null })
          }
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> Add stop
        </Button>
        {form.formState.errors.downtime?.message && (
          <p role="alert" className="text-2xs">
            {form.formState.errors.downtime.message}
          </p>
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Rejects by failed check</legend>
        {rejects.fields.length === 0 && <p className="text-sm text-muted">No rejects recorded.</p>}
        {rejects.fields.map((f, i) => (
          <div key={f.id} className="grid grid-cols-[11rem_6rem_auto] items-end gap-2">
            <SelectField
              name={`rejects.${i}.reason`}
              label={`Reject ${i + 1} check`}
              options={REJECT_REASONS.map((r) => ({ value: r, label: REJECT_REASON_LABELS[r] }))}
            />
            <TextField name={`rejects.${i}.count`} label="Units" type="number" min="1" />
            <IconButton
              label={`Remove reject ${i + 1}`}
              onClick={() => rejects.remove(i)}
              className="mb-0.5"
            >
              <Trash2 className="h-4 w-4" />
            </IconButton>
          </div>
        ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => rejects.append({ reason: 'labelOffsetMm', count: '' })}
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> Add reject reason
        </Button>
      </fieldset>

      <TextareaField name="notes" label="Notes" rows={2} />

      <div className="rounded border bg-surface2/40 px-3 py-2 text-sm" aria-live="polite">
        <span className="text-muted">This shift: </span>
        <span className="font-mono">
          A {pct(preview.availability)} × P {pct(preview.performance)} × Q {pct(preview.quality)} =
          OEE {pct(preview.oee)}
        </span>
        <span className="text-muted"> · {int(preview.runMin)} min running</span>
        {num(values.totalCount) > Math.round(preview.idealCount) && (
          <p className="mt-1 border-l-2 border-bottleneck pl-2 text-2xs">
            More units than the line can make at its rated speed ({int(preview.idealCount)} in{' '}
            {int(preview.runMin)} min). Check the count and the downtime; performance is capped at
            100%.
          </p>
        )}
      </div>
      {serverError && (
        <p role="alert" className="border-l-2 border-bottleneck pl-2 text-sm">
          {errorMessage(serverError)}
        </p>
      )}
    </Form>
  );
}

/**
 * Log a shift's output (module 12). Pick line, day and shift; the draft fills in the planned
 * time, breakdown downtime from work orders and rejects from QC; the operator adds the counts.
 */
export function ShiftLogDialog({
  open,
  onClose,
  lines,
  plant,
  defaultLineId,
  defaultDay,
  defaultShift,
}) {
  const ids = useId();
  const fallback = useMemo(
    () => lastFinishedShift(plant?.shifts ?? [], plant?.timezone ?? 'UTC'),
    [plant],
  );
  const [lineId, setLineId] = useState(defaultLineId || lines[0]?.id || '');
  const [day, setDay] = useState(defaultDay ?? fallback?.day ?? '');
  const [shift, setShift] = useState(
    defaultShift ?? fallback?.shift ?? plant?.shifts?.[0]?.name ?? '',
  );
  const ready = Boolean(lineId && day && shift);
  const draft = useGetProductionDraftQuery({ lineId, day, shift }, { skip: !open || !ready });
  const current = draft.currentData;

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Log shift output"
      description="What the line made in one shift. OEE is worked out from it."
      className="max-w-3xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="shift-log-form" disabled={!current}>
            {current?.existing ? 'Save correction' : 'Log shift'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div className={pickerField}>
            <label htmlFor={`${ids}-line`}>Line</label>
            <select
              id={`${ids}-line`}
              className={inputClass}
              value={lineId}
              onChange={(e) => setLineId(e.target.value)}
            >
              {lines.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          <div className={pickerField}>
            <label htmlFor={`${ids}-day`}>Day the shift started</label>
            <input
              id={`${ids}-day`}
              type="date"
              className={inputClass}
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
          </div>
          <div className={pickerField}>
            <label htmlFor={`${ids}-shift`}>Shift</label>
            <select
              id={`${ids}-shift`}
              className={inputClass}
              value={shift}
              onChange={(e) => setShift(e.target.value)}
            >
              {(plant?.shifts ?? []).map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name} ({s.start}–{s.end})
                </option>
              ))}
            </select>
          </div>
        </div>
        {!ready ? null : !current && draft.isFetching ? (
          <Skeleton label="Loading the shift" className="h-64" />
        ) : draft.error ? (
          <ErrorState
            title="Could not load this shift"
            message={errorMessage(draft.error)}
            onRetry={draft.refetch}
          />
        ) : current ? (
          <CountsForm
            key={`${lineId} ${day} ${shift} ${current.existing?.version ?? 0}`}
            draft={current}
            onDone={onClose}
          />
        ) : null}
      </div>
    </Modal>
  );
}
