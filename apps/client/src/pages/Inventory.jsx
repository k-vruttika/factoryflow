import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Package, Plus } from 'lucide-react';
import {
  ITEM_CATEGORIES,
  ITEM_CATEGORY_LABELS,
  MOVEMENT_TYPE_LABELS,
  PERMISSIONS,
  formatInr,
} from '@factoryflow/shared';
import {
  Button,
  DataTable,
  EmptyState,
  Panel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui';
import { useCan } from '../auth/hooks.js';
import { cn } from '../lib/cn.js';
import { formatDateTime } from '../lib/format.js';
import { errorMessage } from '../store/api.js';
import {
  useGetReorderListQuery,
  useListItemsQuery,
  useListMovementsInfiniteQuery,
} from '../store/planningApi.js';
import { ItemModal, LowBadge, StockBar, StockModal } from '../features/planning/inventory.jsx';
import { inputClass } from '../features/line-designer/parts.jsx';
import { useCurrentLine } from '../features/lines/useCurrentLine.js';
import { LinePicker } from '../features/twin/pickers.jsx';
import { PageTitle } from '../layout/PageTitle.jsx';

const num = (n) => n.toLocaleString('en-IN');

function StockTab() {
  const canManage = useCan(PERMISSIONS.MANAGE_ORDERS);
  const current = useCurrentLine({ allowAll: true });
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const items = useListItemsQuery({
    q,
    category,
    lineId: current.lineId ?? undefined,
    low: lowOnly ? 'true' : undefined,
  });
  const [editing, setEditing] = useState(null);
  const [moving, setMoving] = useState(null); // { item, kind }

  const columns = [
    {
      key: 'name',
      header: 'Item',
      accessor: (i) => i.name,
      sortable: true,
      render: (i) => (
        <span className="flex items-center gap-2">
          <span>
            {i.name}
            <span className="block font-mono text-2xs text-muted">
              {i.sku} · {ITEM_CATEGORY_LABELS[i.category]}
            </span>
          </span>
          <LowBadge item={i} />
        </span>
      ),
    },
    {
      key: 'bar',
      header: 'Stock level',
      render: (i) => (
        <div className="w-56">
          <StockBar item={i} />
        </div>
      ),
    },
    {
      key: 'available',
      header: 'Available',
      align: 'right',
      mono: true,
      accessor: (i) => i.available,
      sortable: true,
      render: (i) => num(i.available),
    },
    {
      key: 'reserved',
      header: 'Reserved',
      align: 'right',
      mono: true,
      accessor: (i) => i.reserved,
      render: (i) => num(i.reserved),
    },
    {
      key: 'stock',
      header: 'In stock',
      align: 'right',
      mono: true,
      accessor: (i) => i.stock,
      render: (i) => `${num(i.stock)} ${i.unit}`,
    },
    {
      key: 'reorder',
      header: 'Reorder at',
      align: 'right',
      mono: true,
      render: (i) => num(i.reorderLevel),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            render: (i) => (
              <div className="flex justify-end gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setMoving({ item: i, kind: 'receipts' })}
                >
                  Receive
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setMoving({ item: i, kind: 'adjustments' })}
                >
                  Adjust
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(i)}>
                  Edit
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name or SKU"
          aria-label="Search items"
          className={cn(inputClass, 'w-60')}
        />
        <LinePicker
          lines={current.lines}
          value={current.lineId}
          onChange={current.setLine}
          allowAll
        />
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">Category</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className={cn(inputClass, 'w-36')}
          >
            <option value="">All</option>
            {ITEM_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {ITEM_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={lowOnly}
            onChange={(e) => setLowOnly(e.target.checked)}
            className="h-4 w-4 accent-current"
          />
          Only items to reorder
        </label>
        <ul className="ml-4 flex items-center gap-3 text-2xs text-muted" aria-label="Stock bar key">
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-good/60" aria-hidden="true" />
            Available
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-muted/50" aria-hidden="true" />
            Reserved
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-0.5 bg-text" aria-hidden="true" />
            Reorder level
          </li>
        </ul>
        {canManage && (
          <Button className="ml-auto" onClick={() => setEditing({})}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add item
          </Button>
        )}
      </div>
      <DataTable
        caption="Packaging stock"
        columns={columns}
        rows={items.data}
        loading={items.isLoading}
        error={items.error ? errorMessage(items.error) : null}
        onRetry={items.refetch}
        emptyTitle={q || category || lowOnly ? 'No items match' : 'No packaging items yet'}
        emptyDescription={
          q || category || lowOnly
            ? undefined
            : 'Add bottles, caps, labels and boxes, and the products that use them.'
        }
      />
      {editing && (
        <ItemModal
          key={editing.id ?? 'new'}
          item={editing.id ? editing : null}
          onClose={() => setEditing(null)}
        />
      )}
      {moving && (
        <StockModal item={moving.item} kind={moving.kind} onClose={() => setMoving(null)} />
      )}
    </div>
  );
}

function ReorderTab() {
  const { data, error, isLoading, refetch } = useGetReorderListQuery();
  const columns = [
    {
      key: 'item',
      header: 'Item',
      render: (r) => (
        <span>
          {r.item.name} <span className="font-mono text-2xs text-muted">{r.item.sku}</span>
        </span>
      ),
    },
    { key: 'supplier', header: 'Supplier', render: (r) => r.item.supplier || '—' },
    {
      key: 'available',
      header: 'Available',
      align: 'right',
      mono: true,
      render: (r) => num(r.item.available),
    },
    {
      key: 'level',
      header: 'Reorder level',
      align: 'right',
      mono: true,
      render: (r) => num(r.item.reorderLevel),
    },
    {
      key: 'qty',
      header: 'Suggested order',
      align: 'right',
      mono: true,
      render: (r) => `${num(r.suggestedQty)} ${r.item.unit}`,
    },
    {
      key: 'unit',
      header: 'Unit cost',
      align: 'right',
      mono: true,
      render: (r) => formatInr(r.item.unitCostPaise),
    },
    {
      key: 'cost',
      header: 'Cost',
      align: 'right',
      mono: true,
      render: (r) => formatInr(r.costPaise),
    },
  ];
  return (
    <div className="space-y-3">
      <DataTable
        caption="Reorder list"
        columns={columns}
        rows={data?.data}
        getRowId={(r) => r.item.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        emptyTitle="Nothing to reorder"
        emptyDescription="Every item is above its reorder level."
      />
      {data?.data.length > 0 && (
        <p className="text-right text-sm">
          Total <span className="font-mono">{formatInr(data.totalCostPaise)}</span>
        </p>
      )}
    </div>
  );
}

function LedgerTab() {
  const movements = useListMovementsInfiniteQuery({});
  const rows = useMemo(() => movements.data?.pages.flatMap((p) => p.data) ?? [], [movements.data]);
  const signed = (n) => (n > 0 ? `+${num(n)}` : n < 0 ? `−${num(-n)}` : '0');
  const columns = [
    {
      key: 'when',
      header: 'When',
      mono: true,
      nowrap: true,
      render: (m) => formatDateTime(m.createdAt),
    },
    {
      key: 'item',
      header: 'Item',
      render: (m) =>
        m.item ? (
          <span>
            {m.item.name} <span className="font-mono text-2xs text-muted">{m.item.sku}</span>
          </span>
        ) : (
          '—'
        ),
    },
    { key: 'type', header: 'Movement', render: (m) => MOVEMENT_TYPE_LABELS[m.type] },
    {
      key: 'qty',
      header: 'Stock change',
      align: 'right',
      mono: true,
      render: (m) => signed(m.quantity),
    },
    {
      key: 'res',
      header: 'Reserved change',
      align: 'right',
      mono: true,
      render: (m) => signed(m.reservedChange),
    },
    {
      key: 'after',
      header: 'Stock / reserved after',
      align: 'right',
      mono: true,
      nowrap: true,
      render: (m) => `${num(m.stockAfter)} / ${num(m.reservedAfter)}`,
    },
    { key: 'order', header: 'Order', mono: true, render: (m) => m.orderCode ?? '—' },
    { key: 'note', header: 'Note', render: (m) => m.note || '—' },
  ];
  return (
    <div className="space-y-3">
      <DataTable
        caption="Stock ledger"
        columns={columns}
        rows={rows}
        loading={movements.isLoading}
        error={movements.error ? errorMessage(movements.error) : null}
        onRetry={movements.refetch}
        emptyTitle="No stock movements yet"
      />
      {movements.hasNextPage && (
        <Button
          variant="secondary"
          onClick={() => movements.fetchNextPage()}
          loading={movements.isFetchingNextPage}
        >
          Load more
        </Button>
      )}
    </div>
  );
}

/** /inventory: packaging stock, the reorder list and the ledger (module 11). */
export default function Inventory() {
  const [params, setParams] = useSearchParams();
  const tab = ['reorder', 'ledger'].includes(params.get('tab')) ? params.get('tab') : 'stock';
  const reorder = useGetReorderListQuery();
  const lowCount = reorder.data?.data.length ?? 0;
  return (
    <div className="space-y-4">
      <PageTitle pageId="inventory">Inventory</PageTitle>
      <Tabs
        value={tab}
        onValueChange={(v) =>
          setParams(
            (prev) => {
              const next = new URLSearchParams(prev);
              if (v === 'stock') next.delete('tab');
              else next.set('tab', v);
              return next;
            },
            { replace: true },
          )
        }
      >
        <TabsList aria-label="Inventory">
          <TabsTrigger value="stock">Stock</TabsTrigger>
          <TabsTrigger value="reorder">
            Reorder list
            {lowCount > 0 && (
              <span className="ml-1.5 rounded-full bg-bottleneck/20 px-1.5 font-mono text-2xs">
                {lowCount}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="ledger">Ledger</TabsTrigger>
        </TabsList>
        <TabsContent value="stock">
          <StockTab />
        </TabsContent>
        <TabsContent value="reorder">
          <ReorderTab />
        </TabsContent>
        <TabsContent value="ledger">
          <LedgerTab />
        </TabsContent>
      </Tabs>
      {reorder.isError && (
        <Panel>
          <EmptyState
            icon={Package}
            title="Could not load the reorder list"
            description={errorMessage(reorder.error)}
          />
        </Panel>
      )}
    </div>
  );
}
