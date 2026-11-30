import { useMemo } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Trash2 } from 'lucide-react';
import {
  ITEM_CATEGORIES,
  ITEM_CATEGORY_LABELS,
  ITEM_UNITS,
  adjustmentSchema,
  createItemSchema,
  paiseToRupees,
  receiptSchema,
  rupeesToPaise,
} from '@factoryflow/shared';
import {
  Badge,
  Button,
  Form,
  IconButton,
  Modal,
  SelectField,
  TextField,
  useToast,
} from '../../components/ui';
import { cn } from '../../lib/cn.js';
import { errorMessage } from '../../store/api.js';
import { useListProductsInfiniteQuery } from '../../store/factoryApi.js';
import {
  useCreateItemMutation,
  useMoveStockMutation,
  useUpdateItemMutation,
} from '../../store/planningApi.js';
import { FormError } from '../../pages/auth/AuthLayout.jsx';

/**
 * Stock as a fill bar: available (solid), reserved (hatched) and the reorder level as a tick.
 * The scale is twice the reorder level or the stock, whichever is larger.
 */
export function StockBar({ item }) {
  const scale = Math.max(item.stock, item.reorderLevel * 2, 1);
  const pct = (v) => `${Math.max(0, Math.min(100, (v / scale) * 100))}%`;
  const label = `${item.name}: ${item.available.toLocaleString()} available, ${item.reserved.toLocaleString()} reserved, reorder at ${item.reorderLevel.toLocaleString()}`;
  return (
    <div
      role="img"
      aria-label={label}
      title={label}
      className="relative h-3 w-full overflow-hidden rounded-sm border bg-bg"
    >
      <span
        className={cn('absolute inset-y-0 left-0', item.low ? 'bg-bottleneck/70' : 'bg-good/60')}
        style={{ width: pct(item.available) }}
      />
      <span
        className="absolute inset-y-0 bg-muted/40 [background-image:repeating-linear-gradient(-45deg,transparent_0_3px,rgb(var(--muted)/0.6)_3px_5px)]"
        style={{ left: pct(item.available), width: pct(item.reserved) }}
      />
      <span
        aria-hidden="true"
        className="absolute inset-y-0 w-0.5 bg-text"
        style={{ left: pct(item.reorderLevel) }}
      />
    </div>
  );
}

export function LowBadge({ item }) {
  return item.low ? <Badge tone="bottleneck">Reorder</Badge> : null;
}

const toForm = (item) => ({
  sku: item?.sku ?? '',
  name: item?.name ?? '',
  category: item?.category ?? 'bottle',
  unit: item?.unit ?? 'pcs',
  stock: 0,
  reorderLevel: item?.reorderLevel ?? 0,
  reorderQty: item?.reorderQty ?? 0,
  unitCostRupees: item ? paiseToRupees(item.unitCostPaise) : '0.00',
  supplier: item?.supplier ?? '',
  usage: item?.usage ?? [],
});

/** The item form takes the unit cost in rupees ("3.50"); the API stores whole paise. */
const formSchema = createItemSchema.omit({ unitCostPaise: true, plantId: true }).extend({
  unitCostRupees: z
    .string()
    .trim()
    .refine((v) => Number.isInteger(rupeesToPaise(v)), 'Rupees with up to 2 decimals, e.g. 3.50'),
});

/** Add or edit an item, with which products use it (packaging per finished unit). */
export function ItemModal({ item, onClose }) {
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
  const editing = Boolean(item?.id);
  const [create, createState] = useCreateItemMutation();
  const [update, updateState] = useUpdateItemMutation();
  const state = editing ? updateState : createState;
  const form = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: toForm(item),
  });
  const usage = useFieldArray({ control: form.control, name: 'usage' });

  async function onSubmit({ unitCostRupees, stock, sku, ...values }) {
    const body = { ...values, unitCostPaise: rupeesToPaise(unitCostRupees) };
    const result = editing
      ? await update({ id: item.id, version: item.version, ...body })
      : await create({ ...body, sku, stock });
    if (result.data) {
      onClose();
      toast({ title: `${editing ? 'Saved' : 'Added'} ${result.data.item.name}`, tone: 'good' });
    }
  }

  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title={editing ? `Edit ${item.name}` : 'Add a packaging item'}
      className="max-w-xl"
    >
      <Form form={form} onSubmit={onSubmit} aria-label="Packaging item">
        <FormError>{errorMessage(state.error)}</FormError>
        <div className="grid grid-cols-2 gap-3">
          <TextField name="sku" label="SKU" required readOnly={editing} hint="e.g. PET-500" />
          <TextField name="name" label="Name" required />
          <SelectField
            name="category"
            label="Category"
            options={ITEM_CATEGORIES.map((c) => ({ value: c, label: ITEM_CATEGORY_LABELS[c] }))}
          />
          <SelectField
            name="unit"
            label="Unit"
            options={ITEM_UNITS.map((u) => ({ value: u, label: u }))}
          />
          {!editing && <TextField name="stock" label="Opening stock" type="number" min={0} />}
          <TextField name="reorderLevel" label="Reorder level" type="number" min={0} required />
          <TextField name="reorderQty" label="Reorder quantity" type="number" min={0} required />
          <TextField name="unitCostRupees" label="Unit cost (₹)" inputMode="decimal" />
          <TextField name="supplier" label="Supplier" />
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Used by (per finished unit)</legend>
          {usage.fields.length === 0 && (
            <p className="text-2xs text-muted">
              Not used by any product yet; orders cannot reserve it.
            </p>
          )}
          {usage.fields.map((field, i) => (
            <div key={field.id} className="grid grid-cols-[1fr_8rem_auto] items-end gap-2">
              <SelectField
                name={`usage.${i}.productId`}
                label="Product"
                options={options}
                placeholder="Pick a product"
              />
              <TextField
                name={`usage.${i}.perUnit`}
                label="Per unit"
                type="number"
                step="any"
                min={0}
                hint="1/24 = 0.041667"
              />
              <IconButton label={`Remove product ${i + 1}`} onClick={() => usage.remove(i)}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </div>
          ))}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => usage.append({ productId: '', perUnit: 1 })}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add product
          </Button>
        </fieldset>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={state.isLoading}>
            {editing ? 'Save changes' : 'Add item'}
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

/** Receive stock (kind receipts) or adjust it (kind adjustments: ± with a reason). */
export function StockModal({ item, kind, onClose }) {
  const { toast } = useToast();
  const receipt = kind === 'receipts';
  const [move, { error, isLoading }] = useMoveStockMutation();
  const form = useForm({
    resolver: zodResolver(receipt ? receiptSchema : adjustmentSchema),
    defaultValues: receipt
      ? { quantity: item.reorderQty || 1, note: '' }
      : { quantity: 0, reason: '' },
  });
  async function onSubmit(values) {
    const result = await move({ id: item.id, kind, ...values });
    if (result.data) {
      onClose();
      toast({
        title: receipt
          ? `Received ${values.quantity.toLocaleString()} ${item.unit} of ${item.name}`
          : `Adjusted ${item.name}`,
        tone: 'good',
      });
    }
  }
  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title={receipt ? `Receive ${item.name}` : `Adjust ${item.name}`}
      description={`${item.stock.toLocaleString()} in stock, ${item.reserved.toLocaleString()} reserved.`}
    >
      <Form form={form} onSubmit={onSubmit} aria-label={receipt ? 'Receive stock' : 'Adjust stock'}>
        <FormError>{errorMessage(error)}</FormError>
        <TextField
          name="quantity"
          label={receipt ? `Quantity (${item.unit})` : `Change (${item.unit}, negative to remove)`}
          type="number"
          required
        />
        {receipt ? (
          <TextField name="note" label="Note" hint="Delivery or invoice number" />
        ) : (
          <TextField name="reason" label="Reason" required hint="e.g. stock count, damaged" />
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={isLoading}>
            {receipt ? 'Receive' : 'Adjust'}
          </Button>
        </div>
      </Form>
    </Modal>
  );
}
