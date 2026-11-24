import { useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import { createPlantSchema } from '@factoryflow/shared';
import {
  Button,
  DataTable,
  Form,
  IconButton,
  Modal,
  Panel,
  TextField,
  useToast,
} from '../../components/ui';
import {
  errorMessage,
  useCreatePlantMutation,
  useDeletePlantMutation,
  useListPlantsQuery,
  useUpdatePlantMutation,
} from '../../store/api.js';
import { FormError } from '../auth/AuthLayout.jsx';

const EMPTY = { name: '', code: '', location: '', timezone: 'Asia/Kolkata', shifts: [] };

function PlantModal({ plant, onClose }) {
  const { toast } = useToast();
  const [create, createState] = useCreatePlantMutation();
  const [update, updateState] = useUpdatePlantMutation();
  const state = plant?.id ? updateState : createState;
  // Mounted fresh for each opening (see the key in PlantsAdmin), so defaults are read once.
  const form = useForm({
    resolver: zodResolver(createPlantSchema),
    defaultValues: plant.id ? { ...EMPTY, ...plant } : EMPTY,
  });
  const shifts = useFieldArray({ control: form.control, name: 'shifts' });

  async function onSubmit(values) {
    const result = plant.id ? await update({ id: plant.id, ...values }) : await create(values);
    if (result.data) {
      onClose();
      toast({ title: `${plant.id ? 'Saved' : 'Created'} ${result.data.plant.name}`, tone: 'good' });
    }
  }

  return (
    <Modal
      open={Boolean(plant)}
      onOpenChange={(open) => !open && onClose()}
      title={plant?.id ? `Edit ${plant.name}` : 'Add a plant'}
    >
      <Form form={form} onSubmit={onSubmit} aria-label="Plant">
        <FormError>{errorMessage(state.error)}</FormError>
        <TextField name="name" label="Name" required />
        <TextField
          name="code"
          label="Code"
          hint="2–12 letters, digits or dashes, e.g. BLR-1"
          required
        />
        <TextField name="location" label="Location" />
        <TextField name="timezone" label="Time zone" hint="IANA name, e.g. Asia/Kolkata" required />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Shifts</legend>
          {shifts.fields.length === 0 && <p className="text-2xs text-muted">No shifts yet.</p>}
          {shifts.fields.map((field, i) => (
            <div key={field.id} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
              <TextField name={`shifts.${i}.name`} label="Name" />
              <TextField name={`shifts.${i}.start`} label="Start" type="time" />
              <TextField name={`shifts.${i}.end`} label="End" type="time" />
              <IconButton label={`Remove shift ${i + 1}`} onClick={() => shifts.remove(i)}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </div>
          ))}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => shifts.append({ name: '', start: '06:00', end: '14:00' })}
            disabled={shifts.fields.length >= 6}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add shift
          </Button>
        </fieldset>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={state.isLoading}>
            {plant?.id ? 'Save changes' : 'Add plant'}
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

function DeleteModal({ plant, onClose }) {
  const { toast } = useToast();
  const [remove, { error, isLoading }] = useDeletePlantMutation();
  async function confirm() {
    const result = await remove(plant.id);
    if (!result.error) {
      onClose();
      toast({ title: `Deleted ${plant.name}` });
    }
  }
  return (
    <Modal
      open={Boolean(plant)}
      onOpenChange={(open) => !open && onClose()}
      title={`Delete ${plant?.name}?`}
      description="Only a plant with no users can be deleted. This cannot be undone."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={isLoading} onClick={confirm}>
            Delete plant
          </Button>
        </>
      }
    >
      <FormError>{errorMessage(error)}</FormError>
    </Modal>
  );
}

export default function PlantsAdmin() {
  const plants = useListPlantsQuery();
  const [editing, setEditing] = useState(null); // null | {} (new) | plant
  const [deleting, setDeleting] = useState(null);

  const columns = [
    { key: 'name', header: 'Name', sortable: true },
    { key: 'code', header: 'Code', sortable: true, mono: true },
    { key: 'location', header: 'Location', render: (p) => p.location || '—' },
    { key: 'timezone', header: 'Time zone', mono: true },
    {
      key: 'shifts',
      header: 'Shifts',
      accessor: (p) => p.shifts.length,
      render: (p) =>
        p.shifts.length ? (
          <span className="font-mono text-xs">
            {p.shifts.map((s) => `${s.name} ${s.start}–${s.end}`).join(' · ')}
          </span>
        ) : (
          '—'
        ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (p) => (
        <span className="inline-flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setEditing(p)}
            aria-label={`Edit ${p.name}`}
          >
            Edit
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setDeleting(p)}
            aria-label={`Delete ${p.name}`}
          >
            Delete
          </Button>
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => setEditing({})}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add plant
        </Button>
      </div>
      <Panel>
        <DataTable
          caption="Plants"
          columns={columns}
          rows={plants.data?.data}
          loading={plants.isLoading}
          error={plants.error ? errorMessage(plants.error) : null}
          onRetry={plants.refetch}
          emptyTitle="No plants yet"
          emptyDescription="Add your first plant, then invite its team."
        />
      </Panel>
      {/* Mounted only while open and keyed per plant, so form and request state start fresh. */}
      {editing && (
        <PlantModal key={editing.id ?? 'new'} plant={editing} onClose={() => setEditing(null)} />
      )}
      {deleting && (
        <DeleteModal key={deleting.id} plant={deleting} onClose={() => setDeleting(null)} />
      )}
    </div>
  );
}
