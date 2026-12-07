import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import {
  CONTAINER_LABELS,
  CONTAINERS,
  PERMISSIONS,
  PRODUCT_TYPE_LABELS,
  PRODUCT_TYPE_VALUES,
  describeFill,
  formatInr,
} from '@factoryflow/shared';
import { Badge, ButtonLink, DataTable, Panel } from '../../components/ui';
import { Button } from '../../components/ui';
import { useCan } from '../../auth/hooks.js';
import { formatDateTime } from '../../lib/format.js';
import { errorMessage } from '../../store/api.js';
import { useListProductsInfiniteQuery } from '../../store/factoryApi.js';
import { useLineNames, useLines } from '../../features/lines/useCurrentLine.js';
import { ProductThumb } from '../../features/products/ProductThumb.jsx';
import { PageTitle } from '../../layout/PageTitle.jsx';

const filterClass = 'h-9 rounded border bg-bg px-3 text-sm';

function useDebounced(value, ms = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/** /products: product profiles of the plant (module 14). */
export default function ProductsList() {
  const canEdit = useCan(PERMISSIONS.DESIGN_LINES);
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [container, setContainer] = useState('');
  const [lineId, setLineId] = useState('');
  const { lines } = useLines();
  const lineName = useLineNames();
  const q = useDebounced(search.trim());
  const products = useListProductsInfiniteQuery({ q, type, container, lineId, limit: 25 });
  const rows = useMemo(() => products.data?.pages.flatMap((p) => p.data) ?? [], [products.data]);
  const filtered = Boolean(q || type || container || lineId);
  const containers = type ? CONTAINERS[type] : Object.keys(CONTAINER_LABELS);

  const columns = [
    {
      key: 'name',
      header: 'Product',
      sortable: true,
      render: (p) => (
        <div className="flex items-center gap-3">
          <ProductThumb product={p} />
          <Link to={`/products/${p.id}`} className="font-medium underline-offset-2 hover:underline">
            {p.name}
          </Link>
        </div>
      ),
    },
    { key: 'sku', header: 'SKU', sortable: true, mono: true },
    {
      key: 'type',
      header: 'Type',
      sortable: true,
      render: (p) => <Badge>{PRODUCT_TYPE_LABELS[p.type]}</Badge>,
    },
    {
      key: 'lines',
      header: 'Lines',
      render: (p) =>
        (p.lineIds ?? []).map(lineName).filter(Boolean).join(', ') || (
          <span className="text-muted">None</span>
        ),
    },
    {
      key: 'container',
      header: 'Container',
      accessor: (p) => CONTAINER_LABELS[p.container],
      render: (p) => CONTAINER_LABELS[p.container],
    },
    {
      key: 'fill',
      header: 'Fill',
      nowrap: true,
      render: (p) => <span className="font-mono text-xs">{describeFill(p)}</span>,
    },
    {
      key: 'pricePaise',
      header: 'Price',
      align: 'right',
      sortable: true,
      render: (p) => <span className="font-mono text-xs">{formatInr(p.pricePaise)}</span>,
    },
    {
      key: 'updatedAt',
      header: 'Updated',
      sortable: true,
      mono: true,
      render: (p) => formatDateTime(p.updatedAt),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle pageId="products">Products</PageTitle>
        {canEdit && (
          <ButtonLink to="/products/new">
            <Plus className="h-4 w-4" aria-hidden="true" />
            New product
          </ButtonLink>
        )}
      </div>
      <Panel
        title="Product profiles"
        info="Liquid, solid and powder products with fill targets and QC limits"
        padded={false}
        actions={
          <div className="flex items-center gap-2">
            <label className="relative block">
              <span className="sr-only">Search products</span>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name or SKU"
                className="h-9 w-52 rounded border bg-bg pl-8 pr-3 text-sm"
              />
            </label>
            <label>
              <span className="sr-only">Filter by type</span>
              <select
                className={filterClass}
                value={type}
                onChange={(e) => {
                  setType(e.target.value);
                  setContainer('');
                }}
              >
                <option value="">All types</option>
                {PRODUCT_TYPE_VALUES.map((t) => (
                  <option key={t} value={t}>
                    {PRODUCT_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="sr-only">Filter by container</span>
              <select
                className={filterClass}
                value={container}
                onChange={(e) => setContainer(e.target.value)}
              >
                <option value="">All containers</option>
                {containers.map((c) => (
                  <option key={c} value={c}>
                    {CONTAINER_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="sr-only">Filter by line</span>
              <select
                className={filterClass}
                value={lineId}
                onChange={(e) => setLineId(e.target.value)}
              >
                <option value="">All lines</option>
                {lines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        }
      >
        <DataTable
          caption="Products"
          columns={columns}
          rows={rows}
          loading={products.isLoading}
          error={products.error ? errorMessage(products.error) : null}
          onRetry={products.refetch}
          emptyTitle={filtered ? 'No products match' : 'No products yet'}
          emptyDescription={
            filtered ? 'Try another search or filter.' : 'Add the products this plant packs.'
          }
          emptyAction={
            !filtered && canEdit ? (
              <ButtonLink to="/products/new">New product</ButtonLink>
            ) : undefined
          }
        />
        {products.hasNextPage && (
          <div className="flex justify-center border-t p-3">
            <Button
              variant="secondary"
              size="sm"
              loading={products.isFetchingNextPage}
              onClick={() => products.fetchNextPage()}
            >
              Load more
            </Button>
          </div>
        )}
      </Panel>
    </div>
  );
}
