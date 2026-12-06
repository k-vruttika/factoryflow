import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronRight, Plus, Search, Trash2, Workflow } from 'lucide-react';
import { PERMISSIONS, createLineSchema } from '@factoryflow/shared';
import {
  Button,
  DataTable,
  Form,
  IconButton,
  Modal,
  Panel,
  TextField,
  TextareaField,
  useToast,
} from '../components/ui';
import { useCan } from '../auth/hooks.js';
import { formatDateTime } from '../lib/format.js';
import { errorMessage } from '../store/api.js';
import {
  useCreateLineMutation,
  useDeleteLineMutation,
  useListLinesInfiniteQuery,
} from '../store/factoryApi.js';
import { FormError } from './auth/AuthLayout.jsx';
import { PageTitle } from '../layout/PageTitle.jsx';

function useDebounced(value, ms = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function NewLineModal({ open, onOpenChange }) {
  const navigate = useNavigate();
  const [create, { error, isLoading }] = useCreateLineMutation();
  const form = useForm({
    resolver: zodResolver(createLineSchema),
    defaultValues: { name: '', description: '' },
  });
  async function onSubmit(values) {
    const result = await create(values);
    if (result.data) {
      onOpenChange(false);
      navigate(`/line-designer/${result.data.line.id}`);
    }
  }
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="New line"
      description="Starts empty. Add machines in the designer."
    >
      <Form form={form} onSubmit={onSubmit} aria-label="New line">
        <FormError>{errorMessage(error)}</FormError>
        <TextField name="name" label="Name" required autoFocus />
        <TextareaField name="description" label="Description" />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" loading={isLoading}>
            Create and open
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

function DeleteLineModal({ line, onClose }) {
  const { toast } = useToast();
  const [remove, { error, isLoading }] = useDeleteLineMutation();
  async function confirm() {
    const result = await remove(line.id);
    if (!result.error) {
      onClose();
      toast({ title: `Deleted ${line.name}` });
    }
  }
  return (
    <Modal
      open={Boolean(line)}
      onOpenChange={(open) => !open && onClose()}
      title={`Delete ${line?.name}?`}
      description={`The line and its ${line?.machineCount ?? 0} machine(s) are removed. This cannot be undone.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={isLoading} onClick={confirm}>
            Delete line
          </Button>
        </>
      }
    >
      <FormError>{errorMessage(error)}</FormError>
    </Modal>
  );
}

/** Machines in flow order: "M01 Rinser → M02 Filler → …" */
function Flow({ machines }) {
  if (machines.length === 0) return <span className="text-muted">No machines yet</span>;
  return (
    <ol className="flex flex-wrap items-center gap-1" aria-label="Machines in flow order">
      {machines.map((m, i) => (
        <li key={m.id} className="flex items-center gap-1">
          {i > 0 && <ChevronRight className="h-3 w-3 text-muted" aria-hidden="true" />}
          <span className="rounded border bg-surface2 px-1.5 py-0.5 text-2xs">
            <span className="font-mono">{m.code}</span> {m.name}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** /line-designer: every line of the plant with its machines and last edit. */
export default function LineDesigner() {
  const canEdit = useCan(PERMISSIONS.DESIGN_LINES);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const lines = useListLinesInfiniteQuery({ q, limit: 25 });
  const rows = useMemo(() => lines.data?.pages.flatMap((p) => p.data) ?? [], [lines.data]);

  const columns = [
    {
      key: 'name',
      header: 'Line',
      sortable: true,
      render: (line) => (
        <div className="min-w-[10rem]">
          <Link
            to={`/line-designer/${line.id}`}
            className="font-medium underline-offset-2 hover:underline"
          >
            {line.name}
          </Link>
          {line.description && (
            <p className="line-clamp-1 text-2xs text-muted">{line.description}</p>
          )}
        </div>
      ),
    },
    { key: 'flow', header: 'Machines', render: (line) => <Flow machines={line.machines} /> },
    { key: 'machineCount', header: 'Count', align: 'right', sortable: true },
    { key: 'version', header: 'Version', mono: true, render: (line) => `v${line.version}` },
    {
      key: 'updatedAt',
      header: 'Last edit',
      sortable: true,
      nowrap: true,
      render: (line) => (
        <div>
          <span className="font-mono text-xs">{formatDateTime(line.updatedAt)}</span>
          {line.updatedBy && <p className="text-2xs text-muted">{line.updatedBy.name}</p>}
        </div>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      nowrap: true,
      align: 'right',
      render: (line) => (
        <div className="flex justify-end gap-1">
          <Link
            to={`/line-designer/${line.id}`}
            className="inline-flex h-8 items-center rounded border px-3 text-sm hover:bg-surface2"
          >
            {canEdit ? 'Open designer' : 'View'}
          </Link>
          {canEdit && (
            <IconButton label={`Delete ${line.name}`} size="sm" onClick={() => setDeleting(line)}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle pageId="line-designer">Line Designer</PageTitle>
        {canEdit && (
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New line
          </Button>
        )}
      </div>
      <Panel
        title="Lines"
        info="Production lines of your plant, machines in flow order"
        actions={
          <label className="relative block">
            <span className="sr-only">Search lines</span>
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search lines"
              className="h-9 w-56 rounded border bg-bg pl-8 pr-3 text-sm"
            />
          </label>
        }
        padded={false}
      >
        <DataTable
          caption="Lines"
          columns={columns}
          rows={rows}
          loading={lines.isLoading}
          error={lines.error ? errorMessage(lines.error) : null}
          onRetry={lines.refetch}
          emptyTitle={q ? 'No lines match' : 'No lines yet'}
          emptyDescription={
            q
              ? 'Try another search.'
              : canEdit
                ? 'Create a line, then add its machines in the designer.'
                : 'A plant manager adds lines here.'
          }
          emptyAction={
            !q && canEdit ? (
              <Button onClick={() => setCreating(true)}>
                <Workflow className="h-4 w-4" aria-hidden="true" />
                New line
              </Button>
            ) : undefined
          }
        />
        {lines.hasNextPage && (
          <div className="flex justify-center border-t p-3">
            <Button
              variant="secondary"
              size="sm"
              loading={lines.isFetchingNextPage}
              onClick={() => lines.fetchNextPage()}
            >
              Load more
            </Button>
          </div>
        )}
      </Panel>
      {creating && <NewLineModal open={creating} onOpenChange={setCreating} />}
      <DeleteLineModal line={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}
