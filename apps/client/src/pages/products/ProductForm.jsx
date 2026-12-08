import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useForm, useFormContext, useWatch } from 'react-hook-form';
import { ArrowLeft, ImagePlus, Trash2 } from 'lucide-react';
import {
  CONTAINER_LABELS,
  CONTAINERS,
  FILL_METHODS,
  PERMISSIONS,
  PRODUCT_IMAGE_MAX_BYTES,
  PRODUCT_IMAGE_TYPES,
  PACK_SIZE_DEFAULTS,
  PRODUCT_TYPE_LABELS,
  PRODUCT_TYPE_VALUES,
  formatInr,
  rupeesToPaise,
} from '@factoryflow/shared';
import {
  Badge,
  Button,
  CheckboxField,
  ErrorState,
  Form,
  Modal,
  Panel,
  SelectField,
  Skeleton,
  TextField,
  TextareaField,
  useToast,
} from '../../components/ui';
import { useCan } from '../../auth/hooks.js';
import { cn } from '../../lib/cn.js';
import { errorMessage } from '../../store/api.js';
import {
  useCreateProductMutation,
  useDeleteProductImageMutation,
  useDeleteProductMutation,
  useGetProductQuery,
  useUpdateProductMutation,
  useUploadProductImageMutation,
} from '../../store/factoryApi.js';
import { useLines } from '../../features/lines/useCurrentLine.js';
import { ProductThumb, TYPE_ICONS } from '../../features/products/ProductThumb.jsx';
import {
  TYPE_FIELDS,
  emptyForm,
  productResolver,
  productToForm,
} from '../../features/products/productForm.js';
import { FormError } from '../auth/AuthLayout.jsx';

const TYPE_HINTS = {
  liquid: 'Juice, oil · bottle · filled by volume',
  solid: 'Biscuits, soap · box or wrapper · counted',
  powder: 'Detergent, flour · pouch or jar · filled by weight',
};

/** Type picker (create only): three large radio cards. */

/** The lines that make this product (checkboxes; stored as `lineIds`). */
function LinesField({ disabled }) {
  const { lines, isLoading } = useLines();
  const { watch, setValue } = useFormContext();
  const chosen = watch('lineIds') ?? [];
  const toggle = (id) =>
    setValue('lineIds', chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id], {
      shouldDirty: true,
    });
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Made on lines</legend>
      {isLoading ? (
        <p className="text-2xs text-muted">Loading lines…</p>
      ) : lines.length === 0 ? (
        <p className="text-2xs text-muted">No lines yet.</p>
      ) : (
        <div className="flex flex-wrap gap-4">
          {lines.map((l) => (
            <label key={l.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[rgb(var(--text))] disabled:opacity-50"
                checked={chosen.includes(l.id)}
                onChange={() => toggle(l.id)}
                disabled={disabled}
              />
              {l.name}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

function TypePicker({ value, onChange, disabled }) {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-1.5 block text-sm font-medium">Product type</legend>
      <div className="grid grid-cols-3 gap-2" role="radiogroup">
        {PRODUCT_TYPE_VALUES.map((t) => {
          const Icon = TYPE_ICONS[t];
          const checked = value === t;
          return (
            <label
              key={t}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-md border p-3 hover:bg-surface2',
                checked && 'ring-2 ring-text',
              )}
            >
              <input
                type="radio"
                name="product-type"
                value={t}
                checked={checked}
                onChange={() => onChange(t)}
                className="sr-only"
              />
              <Icon className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
              <span>
                <span className="block text-sm font-medium">{PRODUCT_TYPE_LABELS[t]}</span>
                <span className="block text-2xs text-muted">{TYPE_HINTS[t]}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function ImagePicker({ product, pending, onPick, onRemove, removing, disabled }) {
  const inputRef = useRef(null);
  const [error, setError] = useState(null);
  const previewUrl = useMemo(() => (pending ? URL.createObjectURL(pending) : null), [pending]);
  useEffect(() => () => previewUrl && URL.revokeObjectURL(previewUrl), [previewUrl]);

  function choose(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!PRODUCT_IMAGE_TYPES.includes(file.type)) return setError('Use a PNG, JPEG or WebP image.');
    if (file.size > PRODUCT_IMAGE_MAX_BYTES) return setError('The image must be 2 MB or smaller.');
    setError(null);
    onPick(file);
  }

  const hasImage = Boolean(pending || product?.image);
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Image</p>
      <ProductThumb product={product ?? {}} previewUrl={previewUrl} size="lg" />
      {!disabled && (
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            type="file"
            accept={PRODUCT_IMAGE_TYPES.join(',')}
            className="sr-only"
            id="product-image"
            onChange={choose}
            aria-label="Product image file"
          />
          <Button variant="secondary" size="sm" onClick={() => inputRef.current?.click()}>
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
            {hasImage ? 'Replace image' : 'Choose image'}
          </Button>
          {hasImage && (
            <Button variant="ghost" size="sm" onClick={onRemove} loading={removing}>
              Remove
            </Button>
          )}
        </div>
      )}
      <p className="text-2xs text-muted">
        PNG, JPEG or WebP, up to 2 MB.{pending && ' Uploaded when you save.'}
      </p>
      {error && (
        <p role="alert" className="border-l-2 border-bottleneck pl-2 text-2xs font-medium">
          {error}
        </p>
      )}
    </div>
  );
}

function PriceField({ disabled }) {
  const price = useWatch({ name: 'price' });
  const paise = rupeesToPaise(price);
  return (
    <TextField
      name="price"
      label="Price per unit (₹)"
      inputMode="decimal"
      required
      disabled={disabled}
      hint={
        Number.isInteger(paise)
          ? `${formatInr(paise)} · stored as ${paise} paise`
          : 'Rupees, up to 2 decimals'
      }
    />
  );
}

function ProductFields({ form, editing, product, disabled }) {
  const type = useWatch({ control: form.control, name: 'type' });
  const fields = TYPE_FIELDS[type];
  const { setValue, getValues } = form;

  function changeType(next) {
    setValue('type', next, { shouldDirty: true });
    if (!CONTAINERS[next].includes(getValues('container'))) {
      setValue('container', CONTAINERS[next][0], { shouldDirty: true });
    }
  }

  return (
    <>
      {editing ? (
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">Type</span>
          <Badge>{PRODUCT_TYPE_LABELS[product.type]}</Badge>
          <span className="text-2xs text-muted">Fixed after creation</span>
        </div>
      ) : (
        <TypePicker value={type} onChange={changeType} disabled={disabled} />
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <TextField name="name" label="Name" required disabled={disabled} />
        <TextField
          name="sku"
          label="SKU"
          hint="2–24 letters, digits or dashes"
          required
          disabled={disabled}
          className="font-mono uppercase"
        />
        <SelectField
          name="container"
          label="Container"
          required
          disabled={disabled}
          options={CONTAINERS[type].map((c) => ({ value: c, label: CONTAINER_LABELS[c] }))}
        />
        <TextField
          name="material"
          label="Material"
          placeholder="e.g. PET plastic"
          required
          disabled={disabled}
        />
        <PriceField disabled={disabled} />
        <TextField
          name="shelfLifeDays"
          label="Shelf life (days)"
          inputMode="numeric"
          disabled={disabled}
        />
        <TextField
          name="packSize"
          label="Units per case"
          hint={`Good units packed in one shipping case. Empty: ${PACK_SIZE_DEFAULTS[type]} for ${PRODUCT_TYPE_LABELS[type].toLowerCase()} products.`}
          inputMode="numeric"
          disabled={disabled}
        />
      </div>
      <TextareaField name="description" label="Description" disabled={disabled} />
      <LinesField disabled={disabled} />

      <section aria-labelledby="fill-heading" className="space-y-3 rounded-md border p-4">
        <h2 id="fill-heading" className="text-sm font-medium">
          Fill <span className="font-normal text-muted">· by {FILL_METHODS[type]}</span>
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {fields.fill.map((f) => (
            <TextField
              key={`${type}-${f.name}`}
              name={`fill.${f.name}`}
              label={`${f.label} (${f.unit})`}
              inputMode="decimal"
              required
              disabled={disabled}
            />
          ))}
        </div>
      </section>

      <section aria-labelledby="qc-heading" className="space-y-3 rounded-md border p-4">
        <h2 id="qc-heading" className="text-sm font-medium">
          QC limits <span className="font-normal text-muted">· checked at the QC station</span>
        </h2>
        <div className="grid gap-4 lg:grid-cols-3">
          {fields.qc.map((f) => (
            <TextField
              key={`${type}-${f.name}`}
              name={`qcLimits.${f.name}`}
              label={`${f.label} (${f.unit})`}
              inputMode="decimal"
              required
              disabled={disabled}
            />
          ))}
        </div>
        <div className="space-y-2">
          {fields.checks.map((f) => (
            <CheckboxField
              key={`${type}-${f.name}`}
              name={`qcLimits.${f.name}`}
              label={f.label}
              disabled={disabled}
            />
          ))}
        </div>
      </section>
    </>
  );
}

function FormSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading product">
      <Skeleton className="h-8 w-64" />
      <Panel>
        <div className="space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-32 w-full" />
        </div>
      </Panel>
    </div>
  );
}

function ProductEditor({ product }) {
  const editing = Boolean(product);
  const canEdit = useCan(PERMISSIONS.DESIGN_LINES);
  const readOnly = !canEdit;
  const navigate = useNavigate();
  const { toast } = useToast();
  const [create, createState] = useCreateProductMutation();
  const [update, updateState] = useUpdateProductMutation();
  const [upload, uploadState] = useUploadProductImageMutation();
  const [removeImage, removeImageState] = useDeleteProductImageMutation();
  const [remove, removeState] = useDeleteProductMutation();
  const [pendingImage, setPendingImage] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const resolver = useMemo(() => productResolver({ editing }), [editing]);
  const form = useForm({ resolver, defaultValues: product ? productToForm(product) : emptyForm() });
  const saveState = editing ? updateState : createState;

  async function onSubmit(payload) {
    const result = editing ? await update({ id: product.id, ...payload }) : await create(payload);
    if (!result.data) return;
    const saved = result.data.product;
    let imageFailed = false;
    if (pendingImage) {
      const up = await upload({ id: saved.id, file: pendingImage });
      imageFailed = Boolean(up.error);
      if (!imageFailed) setPendingImage(null);
    }
    toast(
      imageFailed
        ? {
            title: `Saved ${saved.name}, but the image upload failed`,
            description: errorMessage(uploadState.error),
            tone: 'alert',
          }
        : { title: `${editing ? 'Saved' : 'Created'} ${saved.name}`, tone: 'good' },
    );
    if (!editing) navigate(`/products/${saved.id}`, { replace: true });
    else form.reset(productToForm(saved));
  }

  async function onRemoveImage() {
    if (pendingImage) return setPendingImage(null);
    const result = await removeImage(product.id);
    if (result.data) toast({ title: 'Image removed' });
  }

  async function onDelete() {
    const result = await remove(product.id);
    if (!result.error) {
      toast({ title: `Deleted ${product.name}` });
      navigate('/products');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link
          to="/products"
          aria-label="Back to products"
          className="flex h-9 w-9 items-center justify-center rounded border hover:bg-surface2"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </Link>
        <h1 className="text-2xl font-bold">{editing ? product.name : 'New product'}</h1>
        {editing && <span className="font-mono text-sm text-muted">{product.sku}</span>}
        {editing && canEdit && (
          <Button
            variant="danger"
            size="sm"
            className="ml-auto"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Delete
          </Button>
        )}
      </div>
      {readOnly && (
        <p role="note" className="rounded border bg-surface2 px-3 py-2 text-sm">
          View only. Plant managers and admins edit products.
        </p>
      )}
      <Panel>
        <Form form={form} onSubmit={onSubmit} aria-label="Product" className="space-y-5">
          <FormError>{errorMessage(saveState.error)}</FormError>
          <div className="grid gap-6 xl:grid-cols-[1fr_12rem]">
            <div className="space-y-5">
              <ProductFields form={form} editing={editing} product={product} disabled={readOnly} />
            </div>
            <ImagePicker
              product={product}
              pending={pendingImage}
              onPick={setPendingImage}
              onRemove={onRemoveImage}
              removing={removeImageState.isLoading}
              disabled={readOnly}
            />
          </div>
          {!readOnly && (
            <div className="flex justify-end gap-2 border-t pt-4">
              <Button variant="ghost" onClick={() => navigate('/products')}>
                Cancel
              </Button>
              <Button type="submit" loading={saveState.isLoading || uploadState.isLoading}>
                {editing ? 'Save changes' : 'Create product'}
              </Button>
            </div>
          )}
        </Form>
      </Panel>
      {editing && (
        <Modal
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={`Delete ${product.name}?`}
          description="The product and its image are removed. This cannot be undone."
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={onDelete} loading={removeState.isLoading}>
                Delete product
              </Button>
            </>
          }
        >
          <FormError>{errorMessage(removeState.error)}</FormError>
        </Modal>
      )}
    </div>
  );
}

/** /products/new and /products/:productId */
export default function ProductForm() {
  const { productId } = useParams();
  const isNew = !productId || productId === 'new';
  const query = useGetProductQuery(productId, { skip: isNew });
  if (isNew) return <ProductEditor key="new" />;
  if (query.isLoading) return <FormSkeleton />;
  if (query.error) {
    return (
      <Panel>
        <ErrorState
          title={query.error.status === 404 ? 'Product not found' : 'Could not load the product'}
          message={errorMessage(query.error)}
          onRetry={query.error.status === 404 ? undefined : query.refetch}
        />
      </Panel>
    );
  }
  return <ProductEditor key={query.data.id} product={query.data} />;
}
