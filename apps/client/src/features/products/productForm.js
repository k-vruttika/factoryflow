import {
  CONTAINERS,
  createProductSchema,
  paiseToRupees,
  rupeesToPaise,
  updateProductSchema,
} from '@factoryflow/shared';

/** Fill and QC fields per type, with labels and units, in form order. */
export const TYPE_FIELDS = {
  liquid: {
    fill: [{ name: 'volumeMl', label: 'Fill volume', unit: 'ml' }],
    qc: [
      { name: 'fillMinMl', label: 'Fill minimum', unit: 'ml' },
      { name: 'fillMaxMl', label: 'Fill maximum', unit: 'ml' },
      { name: 'labelOffsetMaxMm', label: 'Label offset allowed', unit: 'mm' },
    ],
    checks: [{ name: 'barcodeRequired', label: 'Barcode must scan' }],
  },
  solid: {
    fill: [
      { name: 'unitsPerPack', label: 'Units per pack', unit: 'pcs' },
      { name: 'targetWeightG', label: 'Target pack weight', unit: 'g' },
    ],
    qc: [
      { name: 'weightMinG', label: 'Weight minimum', unit: 'g' },
      { name: 'weightMaxG', label: 'Weight maximum', unit: 'g' },
    ],
    checks: [
      { name: 'checkBatchCode', label: 'Check batch code on label' },
      { name: 'checkExpiry', label: 'Check expiry date on label' },
    ],
  },
  powder: {
    fill: [{ name: 'netWeightG', label: 'Net weight', unit: 'g' }],
    qc: [
      { name: 'weightMinG', label: 'Weight minimum', unit: 'g' },
      { name: 'weightMaxG', label: 'Weight maximum', unit: 'g' },
    ],
    checks: [
      { name: 'sealCheck', label: 'Check seal' },
      { name: 'printCheck', label: 'Check print' },
    ],
  },
};

const NUMERIC_DEFAULTS = {
  fill: { volumeMl: '', unitsPerPack: '', targetWeightG: '', netWeightG: '' },
  qcLimits: {
    fillMinMl: '',
    fillMaxMl: '',
    labelOffsetMaxMm: '',
    weightMinG: '',
    weightMaxG: '',
  },
};
const CHECK_DEFAULTS = {
  barcodeRequired: true,
  checkBatchCode: true,
  checkExpiry: true,
  sealCheck: true,
  printCheck: true,
};

/**
 * Form values hold every type's fields at once (as strings, the way inputs give them), so
 * switching type keeps what was typed. `toPayload` picks the chosen type's fields.
 */
export function emptyForm(type = 'liquid') {
  return {
    type,
    name: '',
    sku: '',
    container: CONTAINERS[type][0],
    material: '',
    price: '',
    shelfLifeDays: '',
    packSize: '',
    description: '',
    lineIds: [],
    fill: { ...NUMERIC_DEFAULTS.fill },
    qcLimits: { ...NUMERIC_DEFAULTS.qcLimits, ...CHECK_DEFAULTS },
  };
}

const str = (v) => (v === null || v === undefined ? '' : String(v));

export function productToForm(p) {
  const base = emptyForm(p.type);
  const { method: _method, ...fill } = p.fill;
  return {
    ...base,
    type: p.type,
    name: p.name,
    sku: p.sku,
    container: p.container,
    material: p.material,
    price: paiseToRupees(p.pricePaise),
    shelfLifeDays: str(p.shelfLifeDays),
    packSize: str(p.packSize),
    description: p.description ?? '',
    lineIds: p.lineIds ?? [],
    fill: {
      ...base.fill,
      ...Object.fromEntries(Object.entries(fill).map(([k, v]) => [k, str(v)])),
    },
    qcLimits: {
      ...base.qcLimits,
      ...Object.fromEntries(
        Object.entries(p.qcLimits).map(([k, v]) => [k, typeof v === 'boolean' ? v : str(v)]),
      ),
    },
  };
}

const toNumber = (v) => (String(v).trim() === '' ? Number.NaN : Number(v));

export function toPayload(values) {
  const fields = TYPE_FIELDS[values.type] ?? TYPE_FIELDS.liquid;
  return {
    type: values.type,
    name: values.name,
    sku: values.sku,
    container: values.container,
    material: values.material,
    pricePaise: rupeesToPaise(values.price),
    description: values.description ?? '',
    lineIds: values.lineIds ?? [],
    packSize: String(values.packSize ?? '').trim() === '' ? null : toNumber(values.packSize),
    shelfLifeDays:
      String(values.shelfLifeDays ?? '').trim() === '' ? null : toNumber(values.shelfLifeDays),
    fill: Object.fromEntries(fields.fill.map((f) => [f.name, toNumber(values.fill[f.name])])),
    qcLimits: Object.fromEntries([
      ...fields.qc.map((f) => [f.name, toNumber(values.qcLimits[f.name])]),
      ...fields.checks.map((f) => [f.name, Boolean(values.qcLimits[f.name])]),
    ]),
  };
}

/** Form field name for an API path: pricePaise is typed in rupees as `price`. */
const FORM_PATH = { pricePaise: 'price' };

function setPath(target, path, value) {
  let node = target;
  path.slice(0, -1).forEach((key) => {
    node[key] ??= {};
    node = node[key];
  });
  if (!(path.at(-1) in node)) node[path.at(-1)] = value;
}

/**
 * React Hook Form resolver: converts the form to the API payload and validates it with the
 * same shared schema the server uses, mapping issue paths back to form fields.
 */
export function productResolver({ editing }) {
  const schema = editing ? updateProductSchema : createProductSchema;
  return (values) => {
    const payload = toPayload(values);
    const result = schema.safeParse(payload);
    if (result.success) return { values: result.data, errors: {} };
    const errors = {};
    for (const issue of result.error.issues) {
      const [head, ...rest] = issue.path;
      const path = [FORM_PATH[head] ?? head, ...rest].map(String);
      let message = issue.message;
      if (head === 'pricePaise') message = 'Enter a price in rupees, like 45 or 45.50';
      setPath(errors, path.length ? path : ['root'], { type: issue.code, message });
    }
    return { values: {}, errors };
  };
}
