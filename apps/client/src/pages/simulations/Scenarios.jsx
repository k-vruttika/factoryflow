import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Copy, CornerDownRight, FlaskConical, Play, Plus, Trash2 } from 'lucide-react';
import { PERMISSIONS, lineNameSchema, objectIdSchema } from '@factoryflow/shared';
import {
  Button,
  ButtonLink,
  DataTable,
  Form,
  IconButton,
  Modal,
  Panel,
  SelectField,
  TextField,
  TextareaField,
  useToast,
} from '../../components/ui';
import { useCan } from '../../auth/hooks.js';
import { SimNav } from '../../features/simulations/parts.jsx';
import { formatDateTime } from '../../lib/format.js';
import { errorMessage } from '../../store/api.js';
import { useListLinesInfiniteQuery } from '../../store/factoryApi.js';
import {
  useCloneScenarioMutation,
  useCreateScenarioMutation,
  useDeleteScenarioMutation,
  useListScenariosQuery,
} from '../../store/simulationApi.js';
import { FormError } from '../auth/AuthLayout.jsx';

const newScenarioSchema = z.object({
  lineId: objectIdSchema,
  name: lineNameSchema,
  description: z.string().trim().max(500),
});

/**
 * Scenarios in version-tree order: each root (no parent in the list), followed by its clones,
 * depth-first. Rows get `depth` for indenting.
 */
export function treeOrder(scenarios) {
  const ids = new Set(scenarios.map((s) => s.id));
  const children = new Map();
  for (const s of scenarios) {
    const parent = s.parentId && ids.has(s.parentId) ? s.parentId : null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(s);
  }
  const out = [];
  const walk = (parent, depth) => {
    const kids = (children.get(parent) ?? []).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );
    for (const s of kids) {
      out.push({ ...s, depth });
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

function NewScenarioModal({ open, onOpenChange }) {
  const navigate = useNavigate();
  const lines = useListLinesInfiniteQuery({ limit: 100 });
  const options = lines.data?.pages.flatMap((p) => p.data) ?? [];
  const [create, { error, isLoading }] = useCreateScenarioMutation();
  const form = useForm({
    resolver: zodResolver(newScenarioSchema),
    defaultValues: { lineId: '', name: '', description: '' },
  });
  async function onSubmit(values) {
    const result = await create(values);
    if (result.data) {
      onOpenChange(false);
      navigate(`/simulation-runs/scenarios/${result.data.scenario.id}`);
    }
  }
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="New scenario"
      description="Takes a copy of the line as it is now. Changing the scenario never changes the line."
    >
      <Form form={form} onSubmit={onSubmit} aria-label="New scenario">
        <FormError>{errorMessage(error)}</FormError>
        <SelectField
          name="lineId"
          label="Line"
          required
          placeholder="Pick a line"
          options={options.map((l) => ({
            value: l.id,
            label: `${l.name} (${l.machineCount} machines, v${l.version})`,
          }))}
        />
        <TextField name="name" label="Name" required placeholder="e.g. Faster filler" />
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

function DeleteScenarioModal({ scenario, onClose }) {
  const { toast } = useToast();
  const [remove, { error, isLoading }] = useDeleteScenarioMutation();
  async function confirm() {
    const result = await remove(scenario.id);
    if (!result.error) {
      onClose();
      toast({ title: `Deleted ${scenario.name}` });
    }
  }
  return (
    <Modal
      open={Boolean(scenario)}
      onOpenChange={(open) => !open && onClose()}
      title={`Delete ${scenario?.name}?`}
      description="Its runs and their results are deleted too. Clones of it are kept. This cannot be undone."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={isLoading} onClick={confirm}>
            Delete scenario
          </Button>
        </>
      }
    >
      <FormError>{errorMessage(error)}</FormError>
    </Modal>
  );
}

/** /simulation-runs/scenarios: every scenario of the plant, clones under their parent. */
export default function Scenarios() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const canRun = useCan(PERMISSIONS.RUN_SIMULATIONS);
  const scenarios = useListScenariosQuery();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [clone, cloneState] = useCloneScenarioMutation();
  const rows = useMemo(() => treeOrder(scenarios.data ?? []), [scenarios.data]);
  const byId = useMemo(
    () => new Map((scenarios.data ?? []).map((s) => [s.id, s])),
    [scenarios.data],
  );

  async function onClone(s) {
    const result = await clone({ id: s.id });
    if (result.data) {
      toast({ title: `Cloned as ${result.data.scenario.name}`, tone: 'good' });
      navigate(`/simulation-runs/scenarios/${result.data.scenario.id}`);
    } else toast({ title: 'Clone failed', description: errorMessage(result.error), tone: 'alert' });
  }

  const columns = [
    {
      key: 'name',
      header: 'Scenario',
      render: (s) => (
        <div
          className="flex min-w-[14rem] items-start gap-1.5"
          style={{ paddingLeft: `${s.depth * 1.25}rem` }}
        >
          {s.depth > 0 && (
            <CornerDownRight
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted"
              aria-label="Clone of the row above"
            />
          )}
          <div>
            <Link
              to={`/simulation-runs/scenarios/${s.id}`}
              className="font-medium underline-offset-2 hover:underline"
            >
              {s.name}
            </Link>
            {s.description && <p className="line-clamp-1 text-2xs text-muted">{s.description}</p>}
          </div>
        </div>
      ),
    },
    { key: 'line', header: 'Line', render: (s) => s.config.line.name },
    {
      key: 'machines',
      header: 'Machines',
      align: 'right',
      mono: true,
      render: (s) => s.config.stations.length,
    },
    { key: 'version', header: 'Version', mono: true, render: (s) => `v${s.version}` },
    {
      key: 'parent',
      header: 'Cloned from',
      render: (s) =>
        s.parentId
          ? (byId.get(s.parentId)?.name ?? <span className="text-muted">deleted</span>)
          : '—',
    },
    {
      key: 'updatedAt',
      header: 'Last edit',
      nowrap: true,
      render: (s) => (
        <div>
          <span className="font-mono text-xs">{formatDateTime(s.updatedAt)}</span>
          {s.updatedBy && <p className="text-2xs text-muted">{s.updatedBy.name}</p>}
        </div>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      nowrap: true,
      render: (s) => (
        <div className="flex justify-end gap-1">
          <ButtonLink variant="secondary" size="sm" to={`/simulation-runs?scenario=${s.id}`}>
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Run
          </ButtonLink>
          {canRun && (
            <>
              <IconButton
                label={`Clone ${s.name}`}
                size="sm"
                disabled={cloneState.isLoading}
                onClick={() => onClone(s)}
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
              </IconButton>
              <IconButton label={`Delete ${s.name}`} size="sm" onClick={() => setDeleting(s)}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">Scenarios</h1>
          {canRun && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              New scenario
            </Button>
          )}
        </div>
        <SimNav />
      </div>
      <Panel
        title="Scenario manager"
        subtitle="Copies of a line to change and simulate. Clones appear under the scenario they came from."
        padded={false}
      >
        <DataTable
          caption="Scenarios"
          columns={columns}
          rows={rows}
          loading={scenarios.isLoading}
          error={scenarios.error ? errorMessage(scenarios.error) : null}
          onRetry={scenarios.refetch}
          emptyTitle="No scenarios yet"
          emptyDescription="Create one from a line, change a machine or a buffer, and run it."
          emptyAction={
            canRun ? (
              <Button onClick={() => setCreating(true)}>
                <FlaskConical className="h-4 w-4" aria-hidden="true" />
                New scenario
              </Button>
            ) : undefined
          }
        />
      </Panel>
      {creating && <NewScenarioModal open={creating} onOpenChange={setCreating} />}
      <DeleteScenarioModal scenario={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}
