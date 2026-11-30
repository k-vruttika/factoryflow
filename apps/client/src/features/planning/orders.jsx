import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ORDER_PRIORITIES, createOrderSchema } from '@factoryflow/shared';
import {
  Badge,
  Button,
  Form,
  Modal,
  SelectField,
  TextField,
  TextareaField,
  useToast,
} from '../../components/ui';
import { cn } from '../../lib/cn.js';
import { errorMessage } from '../../store/api.js';
import { useListLinesInfiniteQuery, useListProductsInfiniteQuery } from '../../store/factoryApi.js';
import {
  useCreateOrderMutation,
  useScheduleOrderMutation,
  useUpdateOrderMutation,
} from '../../store/planningApi.js';
import { FormError } from '../../pages/auth/AuthLayout.jsx';
import { inputClass } from '../line-designer/parts.jsx';

const STATUS_TONE = {
  draft: 'neutral',
  scheduled: 'changeover',
  completed: 'good',
  cancelled: 'neutral',
};
const RES_LABEL = { none: 'Not reserved', reserved: 'Reserved', consumed: 'Consumed' };

export function OrderStatusChip({ status }) {
  return (
    <Badge tone={STATUS_TONE[status] ?? 'neutral'} className="capitalize">
      {status}
    </Badge>
  );
}

export function ReservationChip({ status }) {
  return (
    <Badge
      tone={status === 'reserved' ? 'good' : 'neutral'}
      className={cn(status === 'none' && 'text-muted')}
    >
      {RES_LABEL[status] ?? status}
    </Badge>
  );
}

const toDateInput = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : '');
const inDays = (n) => toDateInput(new Date(Date.now() + n * 86_400_000).toISOString());

/** Create or edit a draft order. Mount it fresh per opening (keyed) so defaults are read once. */
export function OrderModal({ order, onClose }) {
  const { toast } = useToast();
  const products = useListProductsInfiniteQuery({ limit: 100, sort: 'name' });
  const options = useMemo(
    () =>
      (products.data?.pages.flatMap((p) => p.data) ?? []).map((p) => ({
        value: p.id,
        label: `${p.name} (${p.sku})`,
      })),
    [products.data],
  );
  const [create, createState] = useCreateOrderMutation();
  const [update, updateState] = useUpdateOrderMutation();
  const editing = Boolean(order?.id);
  const state = editing ? updateState : createState;
  const form = useForm({
    resolver: zodResolver(createOrderSchema),
    defaultValues: editing
      ? {
          productId: order.product.id,
          quantity: order.quantity,
          dueDate: toDateInput(order.dueDate),
          priority: order.priority,
          notes: order.notes,
        }
      : { productId: '', quantity: 1000, dueDate: inDays(3), priority: 'normal', notes: '' },
  });

  async function onSubmit(values) {
    const due = new Date(values.dueDate);
    due.setUTCHours(18, 0, 0, 0); // due by the end of that day (IST evening)
    const body = {
      quantity: values.quantity,
      dueDate: due.toISOString(),
      priority: values.priority,
      notes: values.notes,
    };
    const result = editing
      ? await update({ id: order.id, version: order.version, ...body })
      : await create({ productId: values.productId, ...body });
    if (result.data) {
      onClose();
      toast({ title: `${editing ? 'Saved' : 'Created'} ${result.data.order.code}`, tone: 'good' });
    }
  }

  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title={editing ? `Edit ${order.code}` : 'New production order'}
    >
      <Form form={form} onSubmit={onSubmit} aria-label="Production order">
        <FormError>{errorMessage(state.error)}</FormError>
        {editing ? (
          <p className="text-sm">
            <span className="text-muted">Product: </span>
            {order.product.name} <span className="font-mono text-2xs">{order.product.sku}</span>
          </p>
        ) : (
          <SelectField
            name="productId"
            label="Product"
            required
            options={options}
            placeholder={products.isLoading ? 'Loading products…' : 'Pick a product'}
          />
        )}
        <div className="grid grid-cols-2 gap-3">
          <TextField name="quantity" label="Quantity (units)" type="number" required min={1} />
          <TextField name="dueDate" label="Due date" type="date" required />
        </div>
        <SelectField
          name="priority"
          label="Priority"
          options={ORDER_PRIORITIES.map((p) => ({
            value: p,
            label: p[0].toUpperCase() + p.slice(1),
          }))}
        />
        <TextareaField name="notes" label="Notes" rows={2} />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={state.isLoading}>
            {editing ? 'Save changes' : 'Create order'}
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

/** Pick the line to schedule an order on. */
export function ScheduleModal({ order, onClose, defaultLineId }) {
  const { toast } = useToast();
  const lines = useListLinesInfiniteQuery({ limit: 50 });
  const list = lines.data?.pages.flatMap((p) => p.data) ?? [];
  const [lineId, setLineId] = useState(defaultLineId ?? '');
  const chosen = lineId || list[0]?.id || '';
  const [schedule, { error, isLoading }] = useScheduleOrderMutation();
  async function confirm() {
    const result = await schedule({ id: order.id, lineId: chosen });
    if (result.data) {
      onClose();
      toast({
        title: `${order.code} scheduled on ${list.find((l) => l.id === chosen)?.name ?? 'the line'}`,
        tone: 'good',
      });
    }
  }
  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Schedule ${order.code}`}
      description="The order becomes one batch at the end of the line's schedule. Drag it on the board to move it."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={confirm} loading={isLoading} disabled={!chosen}>
            Schedule
          </Button>
        </>
      }
    >
      <FormError>{errorMessage(error)}</FormError>
      <label className="block space-y-1.5 text-sm">
        <span className="font-medium">Line</span>
        <select className={inputClass} value={chosen} onChange={(e) => setLineId(e.target.value)}>
          {list.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
    </Modal>
  );
}

/** The 409 of a reservation: which items are short. */
export function ShortageModal({ error, onClose }) {
  const shortages = error?.data?.error?.details?.shortages ?? [];
  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title="Not enough packaging"
      description="Nothing was reserved. Receive stock for these items, then reserve again."
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <table className="w-full text-sm">
        <thead className="text-left text-2xs uppercase tracking-wider text-muted">
          <tr>
            <th className="py-1 font-medium">Item</th>
            <th className="py-1 text-right font-medium">Needed</th>
            <th className="py-1 text-right font-medium">Available</th>
          </tr>
        </thead>
        <tbody>
          {shortages.map((s) => (
            <tr key={s.itemId} className="border-t">
              <td className="py-1.5">
                {s.name} <span className="font-mono text-2xs text-muted">{s.sku}</span>
              </td>
              <td className="py-1.5 text-right font-mono">{s.need.toLocaleString()}</td>
              <td className="py-1.5 text-right font-mono text-bottleneck">
                {s.available.toLocaleString()}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
