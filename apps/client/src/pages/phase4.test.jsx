import { describe, expect, test } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { defaultMachine } from '@factoryflow/shared';
import { PLANT_ID, apiError, jsonResponse, makeUser, mockApi, renderApp } from '../test/utils.jsx';

const id = (n) => n.toString(16).padStart(24, '0');
const LINE_ID = id(500);
const manager = makeUser('plantManager');
const operator = makeUser('operator');

function line(overrides = {}) {
  const machines = [
    { id: id(1), ...defaultMachine('rinser', { code: 'M01', name: 'Rinser' }) },
    { id: id(2), ...defaultMachine('filler', { code: 'M02', name: 'Filler' }) },
  ].map((m) => ({
    ...m,
    lineId: LINE_ID,
    plantId: PLANT_ID,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  }));
  return {
    id: LINE_ID,
    plantId: PLANT_ID,
    name: 'Line A',
    description: '',
    version: 3,
    layout: {
      nodes: [
        { id: id(1), kind: 'machine', x: 40, y: 120 },
        { id: id(2), kind: 'machine', x: 240, y: 120 },
      ],
      edges: [{ id: id(100), from: id(1), to: id(2) }],
    },
    buffers: [],
    machines,
    updatedBy: { id: manager.id, name: 'Meera Manager' },
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-20T10:00:00.000Z',
    ...overrides,
  };
}

/** PUT handler echoing the saved design with version + 1. */
const echoSave = ({ body }) => {
  const { version, ...design } = body;
  return {
    line: line({
      ...design,
      version: version + 1,
      machines: design.machines.map((m) => ({
        ...m,
        lineId: LINE_ID,
        plantId: PLANT_ID,
        createdAt: 'x',
        updatedAt: 'x',
      })),
    }),
  };
};

describe('lines list', () => {
  test('shows machines in flow order and the last edit; editors can add lines', async () => {
    mockApi(
      {
        'GET /lines': {
          data: [
            {
              ...line(),
              machineCount: 2,
              bufferCount: 0,
              machines: [
                { id: id(1), code: 'M01', name: 'Rinser', type: 'rinser' },
                { id: id(2), code: 'M02', name: 'Filler', type: 'filler' },
              ],
            },
          ],
          nextCursor: null,
        },
      },
      { user: manager },
    );
    renderApp('/line-designer');
    const table = await screen.findByRole('table', { name: 'Lines' });
    const row = (await within(table).findByText('Line A')).closest('tr');
    const flow = within(row).getByRole('list', { name: 'Machines in flow order' });
    expect(
      within(flow)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['M01 Rinser', 'M02 Filler']);
    expect(within(row).getByText('Meera Manager')).toBeInTheDocument();
    expect(within(row).getByText('v3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New line' })).toBeInTheDocument();
  });

  test('empty and error states', async () => {
    mockApi({ 'GET /lines': () => apiError(500, 'INTERNAL_ERROR', 'Boom') }, { user: operator });
    renderApp('/line-designer');
    expect(await screen.findByText('Could not load data')).toBeInTheDocument();
  });
});

describe('line designer', () => {
  test('operators get a read-only view: no palette, disabled fields, no saves', async () => {
    const api = mockApi({ 'GET /lines/:id': { line: line() } }, { user: operator });
    renderApp(`/line-designer/${LINE_ID}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Line A' })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('View only. Your role (Operator)');
    expect(screen.queryByRole('complementary', { name: 'Palette' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Connect .* to the next step/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^M01 Rinser, Rinser/ }));
    const inspector = screen.getByRole('complementary', { name: 'Inspector' });
    expect(within(inspector).getByRole('group', { name: 'M01 parameters' })).toBeDisabled();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(api.calls('PUT /lines/:id')).toHaveLength(0);
  });

  test('adding a machine autosaves with the version; Ctrl+Z undoes it', async () => {
    const api = mockApi(
      { 'GET /lines/:id': { line: line() }, 'PUT /lines/:id': echoSave },
      { user: manager },
    );
    renderApp(`/line-designer/${LINE_ID}`);
    const palette = await screen.findByRole('complementary', { name: 'Palette' });
    await userEvent.click(within(palette).getByRole('button', { name: 'Add Packer' }));
    const canvas = screen.getByRole('group', { name: 'Line layout canvas' });
    expect(within(canvas).getByRole('button', { name: /^M03 Packer, Packer/ })).toBeInTheDocument();

    await waitFor(() => expect(api.calls('PUT /lines/:id')).toHaveLength(1), { timeout: 3000 });
    const sent = api.calls('PUT /lines/:id')[0].body;
    expect(sent.version).toBe(3);
    expect(sent.machines.map((m) => m.code)).toEqual(['M01', 'M02', 'M03']);
    await waitFor(() =>
      expect(document.querySelector('[data-save-status]').dataset.saveStatus).toBe('saved'),
    );

    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    expect(within(canvas).queryByRole('button', { name: /^M03 Packer, Packer/ })).toBeNull();
    await waitFor(() => expect(api.calls('PUT /lines/:id')).toHaveLength(2), { timeout: 3000 });
    const second = api.calls('PUT /lines/:id')[1].body;
    expect(second.version).toBe(4);
    expect(second.machines).toHaveLength(2);
  });

  test('connecting through the inspector and an invalid value blocks saving', async () => {
    const api = mockApi(
      {
        'GET /lines/:id': { line: line({ layout: { ...line().layout, edges: [] } }) },
        'PUT /lines/:id': echoSave,
      },
      { user: manager },
    );
    renderApp(`/line-designer/${LINE_ID}`);
    await userEvent.click(await screen.findByRole('button', { name: /^M01 Rinser, Rinser/ }));
    const inspector = screen.getByRole('complementary', { name: 'Inspector' });
    await userEvent.selectOptions(within(inspector).getByLabelText(/^Feeds into/), id(2));
    await waitFor(() => expect(api.calls('PUT /lines/:id')).toHaveLength(1), { timeout: 3000 });
    expect(api.calls('PUT /lines/:id')[0].body.layout.edges).toMatchObject([
      { from: id(1), to: id(2) },
    ]);

    const speed = within(inspector).getByLabelText(/Rated speed/);
    await userEvent.clear(speed);
    await userEvent.type(speed, 'abc');
    expect(
      await screen.findByText('Not saved: Enter a number', {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(api.calls('PUT /lines/:id')).toHaveLength(1);
  });

  test('a 409 opens merge-or-reload; reload shows their version', async () => {
    const theirs = line({
      version: 4,
      name: 'Line A (theirs)',
      updatedBy: { id: 'x', name: 'Asha Admin' },
    });
    const api = mockApi(
      {
        'GET /lines/:id': { line: line() },
        'PUT /lines/:id': () =>
          jsonResponse(
            {
              error: {
                code: 'CONFLICT',
                message: 'Changed by Asha Admin',
                details: { current: theirs },
              },
            },
            409,
          ),
      },
      { user: manager },
    );
    renderApp(`/line-designer/${LINE_ID}`);
    const palette = await screen.findByRole('complementary', { name: 'Palette' });
    await userEvent.click(within(palette).getByRole('button', { name: 'Add Packer' }));
    const dialog = await screen.findByRole('dialog', {}, { timeout: 3000 });
    expect(dialog).toHaveTextContent('Asha Admin saved version 4');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reload their version' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Line A (theirs)' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^M03 Packer, Packer/ })).toBeNull();
    expect(api.calls('PUT /lines/:id')).toHaveLength(1);
  });

  test('merge keeps my change on top of theirs and saves against their version', async () => {
    const theirs = line({ version: 4, description: 'their note' });
    let calls = 0;
    const api = mockApi(
      {
        'GET /lines/:id': { line: line() },
        'PUT /lines/:id': (req) => {
          calls += 1;
          if (calls === 1) {
            return jsonResponse(
              { error: { code: 'CONFLICT', message: 'x', details: { current: theirs } } },
              409,
            );
          }
          return echoSave(req);
        },
      },
      { user: manager },
    );
    renderApp(`/line-designer/${LINE_ID}`);
    const palette = await screen.findByRole('complementary', { name: 'Palette' });
    await userEvent.click(within(palette).getByRole('button', { name: 'Add Packer' }));
    const dialog = await screen.findByRole('dialog', {}, { timeout: 3000 });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Merge my changes' }));
    await waitFor(() => expect(api.calls('PUT /lines/:id')).toHaveLength(2), { timeout: 3000 });
    const merged = api.calls('PUT /lines/:id')[1].body;
    expect(merged.version).toBe(4);
    expect(merged.description).toBe('their note');
    expect(merged.machines.map((m) => m.code)).toEqual(['M01', 'M02', 'M03']);
  });
});

const product = (overrides = {}) => ({
  id: id(700),
  plantId: PLANT_ID,
  type: 'liquid',
  name: 'Mango Juice 500 ml',
  sku: 'MJ-500',
  container: 'pet-bottle',
  material: 'PET plastic',
  pricePaise: 4550,
  description: '',
  shelfLifeDays: 180,
  fill: { method: 'volume', volumeMl: 500 },
  qcLimits: { fillMinMl: 495, fillMaxMl: 510, labelOffsetMaxMm: 2, barcodeRequired: true },
  image: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  ...overrides,
});

describe('products', () => {
  test('list shows price in rupees, type and fill', async () => {
    mockApi({ 'GET /products': { data: [product()], nextCursor: null } }, { user: operator });
    renderApp('/products');
    const table = await screen.findByRole('table', { name: 'Products' });
    const row = (await within(table).findByText('Mango Juice 500 ml')).closest('tr');
    expect(within(row).getByText('₹45.50')).toBeInTheDocument();
    expect(within(row).getByText('Liquid')).toBeInTheDocument();
    expect(within(row).getByText('500 ml')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'New product' })).toBeNull(); // operator
  });

  test('the form changes fields by type and posts the price in paise', async () => {
    const api = mockApi(
      {
        'GET /products': { data: [], nextCursor: null },
        'POST /products': ({ body }) =>
          jsonResponse(
            {
              product: product({ ...body, id: id(701), fill: { method: 'weight', ...body.fill } }),
            },
            201,
          ),
        'GET /products/:id': { product: product({ id: id(701), type: 'powder' }) },
      },
      { user: manager },
    );
    renderApp('/products/new');
    expect(await screen.findByLabelText(/^Fill volume \(ml\)/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: /Powder/ }));
    expect(screen.queryByLabelText(/^Fill volume \(ml\)/)).toBeNull();
    expect(screen.getByLabelText(/^Net weight \(g\)/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Container/)).toHaveValue('pouch');

    await userEvent.type(screen.getByLabelText(/^Name/), 'Detergent 1 kg');
    await userEvent.type(screen.getByLabelText(/^SKU/), 'dp-1000');
    await userEvent.type(screen.getByLabelText(/^Material/), 'LDPE');
    await userEvent.type(screen.getByLabelText(/Price per unit/), '120.5');
    await userEvent.type(screen.getByLabelText(/^Net weight \(g\)/), '1000');
    await userEvent.type(screen.getByLabelText(/^Weight minimum \(g\)/), '995');
    await userEvent.type(screen.getByLabelText(/^Weight maximum \(g\)/), '990');
    await userEvent.click(screen.getByRole('button', { name: 'Create product' }));
    expect(
      await screen.findByText('Net weight must be between the QC minimum and maximum'),
    ).toBeInTheDocument();
    expect(api.calls('POST /products')).toHaveLength(0);

    await userEvent.clear(screen.getByLabelText(/^Weight maximum \(g\)/));
    await userEvent.type(screen.getByLabelText(/^Weight maximum \(g\)/), '1015');
    await userEvent.click(screen.getByRole('button', { name: 'Create product' }));
    await waitFor(() => expect(api.calls('POST /products')).toHaveLength(1));
    expect(api.calls('POST /products')[0].body).toMatchObject({
      type: 'powder',
      sku: 'DP-1000',
      pricePaise: 12050,
      container: 'pouch',
      fill: { netWeightG: 1000 },
      qcLimits: { weightMinG: 995, weightMaxG: 1015, sealCheck: true, printCheck: true },
    });
  });

  test('a QC inspector sees the product read-only', async () => {
    mockApi({ 'GET /products/:id': { product: product() } }, { user: makeUser('qcInspector') });
    renderApp(`/products/${id(700)}`);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Mango Juice 500 ml' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Price per unit/)).toBeDisabled();
    expect(screen.getByLabelText(/Price per unit/)).toHaveValue('45.50');
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });
});
