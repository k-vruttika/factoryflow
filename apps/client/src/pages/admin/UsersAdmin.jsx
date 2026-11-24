import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Search, UserPlus } from 'lucide-react';
import {
  ROLE_LABELS,
  ROLE_VALUES,
  inviteSchema,
  nameSchema,
  objectIdSchema,
  roleSchema,
} from '@factoryflow/shared';
import { z } from 'zod';
import {
  Badge,
  Button,
  DataTable,
  Form,
  Modal,
  Panel,
  SelectField,
  StatusChip,
  TextField,
  useToast,
} from '../../components/ui';
import { useCurrentUser } from '../../auth/hooks.js';
import {
  errorMessage,
  useInviteUserMutation,
  useListPlantsQuery,
  useListUsersInfiniteQuery,
  useUpdateUserMutation,
} from '../../store/api.js';
import { formatDateTime } from '../../lib/format.js';
import { FormError } from '../auth/AuthLayout.jsx';

const roleOptions = ROLE_VALUES.map((value) => ({ value, label: ROLE_LABELS[value] }));
const STATUS = {
  active: { status: 'ok', label: 'Active' },
  invited: { status: 'idle', label: 'Invite pending' },
  deactivated: { status: 'idle', label: 'Deactivated' },
};

const filterClass = 'h-10 rounded border bg-bg px-3 text-sm';

function useDebounced(value, ms = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function InviteModal({ open, onOpenChange, plantOptions, initial }) {
  const { toast } = useToast();
  // Mounted fresh for each opening (see the key in UsersAdmin), so defaults are read once.
  const [invite, { error, isLoading }] = useInviteUserMutation();
  const form = useForm({
    resolver: zodResolver(inviteSchema),
    defaultValues: {
      email: initial?.email ?? '',
      name: initial?.name ?? '',
      role: initial?.role ?? 'operator',
      plantId: initial?.plantId ?? plantOptions[0]?.value ?? '',
    },
  });
  // The plant list may still be loading when the modal opens.
  const { getValues, setValue } = form;
  const firstPlant = plantOptions[0]?.value;
  useEffect(() => {
    if (firstPlant && !getValues('plantId')) setValue('plantId', firstPlant);
  }, [firstPlant, getValues, setValue]);

  async function onSubmit(values) {
    const result = await invite(values);
    if (!result.data) return;
    onOpenChange(false);
    toast(
      result.data.emailSent
        ? {
            title: `Invite sent to ${values.email}`,
            description: import.meta.env.DEV
              ? 'In development the link is printed in the server console.'
              : 'The link works once and expires in 72 hours.',
            tone: 'good',
          }
        : {
            title: 'Invite saved, but the email failed',
            description: 'Check the mail settings, then use Resend invite.',
            tone: 'alert',
          },
    );
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={initial ? 'Resend invite' : 'Invite a user'}
      description="They get an email link to choose a password. The link works once."
    >
      <Form form={form} onSubmit={onSubmit} aria-label="Invite user">
        <FormError>{errorMessage(error)}</FormError>
        <TextField name="email" label="Email" type="email" required readOnly={Boolean(initial)} />
        <TextField name="name" label="Name" required />
        <SelectField name="role" label="Role" options={roleOptions} required />
        <SelectField
          name="plantId"
          label="Plant"
          options={plantOptions}
          placeholder={plantOptions.length ? undefined : 'Create a plant first'}
          required
        />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" loading={isLoading}>
            {initial ? 'Resend invite' : 'Send invite'}
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

const editSchema = z.object({ name: nameSchema, role: roleSchema, plantId: objectIdSchema });

function EditUserModal({ user, onClose, plantOptions, isSelf }) {
  const { toast } = useToast();
  const [update, { error, isLoading }] = useUpdateUserMutation();
  const form = useForm({
    resolver: zodResolver(editSchema),
    defaultValues: { name: user.name, role: user.role, plantId: user.plantId },
  });

  async function onSubmit(values) {
    const changes = Object.fromEntries(
      Object.entries(values).filter(([key, value]) => value !== user[key]),
    );
    if (Object.keys(changes).length === 0) return onClose();
    const result = await update({ id: user.id, ...changes });
    if (result.data) {
      onClose();
      toast({ title: `Updated ${result.data.user.name}`, tone: 'good' });
    }
  }

  return (
    <Modal
      open={Boolean(user)}
      onOpenChange={(open) => !open && onClose()}
      title="Edit user"
      description={user?.email}
    >
      <Form form={form} onSubmit={onSubmit} aria-label="Edit user">
        <FormError>{errorMessage(error)}</FormError>
        <TextField name="name" label="Name" required />
        {isSelf ? (
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Role</p>
            <p className="text-sm">{ROLE_LABELS[user?.role]}</p>
            <p className="text-2xs text-muted">
              You cannot change your own role. Ask another admin.
            </p>
          </div>
        ) : (
          <SelectField name="role" label="Role" options={roleOptions} required />
        )}
        <SelectField name="plantId" label="Plant" options={plantOptions} required />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={isLoading}>
            Save changes
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

function StatusModal({ user, onClose }) {
  const { toast } = useToast();
  const [update, { error, isLoading }] = useUpdateUserMutation();
  const deactivating = user?.status !== 'deactivated';
  async function confirm() {
    const result = await update({ id: user.id, status: deactivating ? 'deactivated' : 'active' });
    if (result.data) {
      onClose();
      toast({ title: `${user.name} ${deactivating ? 'deactivated' : 'reactivated'}` });
    }
  }
  return (
    <Modal
      open={Boolean(user)}
      onOpenChange={(open) => !open && onClose()}
      title={deactivating ? `Deactivate ${user?.name}?` : `Reactivate ${user?.name}?`}
      description={
        deactivating
          ? 'They are signed out everywhere and cannot sign in until reactivated.'
          : 'They can sign in again with their existing password.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={deactivating ? 'danger' : 'primary'}
            loading={isLoading}
            onClick={confirm}
          >
            {deactivating ? 'Deactivate' : 'Reactivate'}
          </Button>
        </>
      }
    >
      <FormError>{errorMessage(error)}</FormError>
    </Modal>
  );
}

export default function UsersAdmin() {
  const me = useCurrentUser();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const q = useDebounced(search.trim());
  const [inviting, setInviting] = useState(null); // null | {} (new) | user (resend)
  const [editing, setEditing] = useState(null);
  const [toggling, setToggling] = useState(null);

  const plants = useListPlantsQuery();
  const plantOptions = useMemo(
    () => (plants.data?.data ?? []).map((p) => ({ value: p.id, label: `${p.name} (${p.code})` })),
    [plants.data],
  );
  const plantName = useMemo(
    () => Object.fromEntries((plants.data?.data ?? []).map((p) => [p.id, p.name])),
    [plants.data],
  );

  const users = useListUsersInfiniteQuery({ q, role, status, limit: 25 });
  const rows = useMemo(() => users.data?.pages.flatMap((page) => page.data) ?? [], [users.data]);
  const filtered = Boolean(q || role || status);

  const columns = [
    {
      key: 'name',
      header: 'Name',
      sortable: true,
      render: (u) => (
        <span className="flex items-center gap-2">
          {u.name}
          {u.id === me?.id && <Badge>You</Badge>}
        </span>
      ),
    },
    { key: 'email', header: 'Email', sortable: true, mono: true },
    {
      key: 'role',
      header: 'Role',
      sortable: true,
      accessor: (u) => ROLE_LABELS[u.role],
      render: (u) => ROLE_LABELS[u.role],
    },
    {
      key: 'plant',
      header: 'Plant',
      accessor: (u) => plantName[u.plantId],
      render: (u) => plantName[u.plantId] ?? '—',
    },
    {
      key: 'status',
      header: 'Status',
      render: (u) => (
        <StatusChip status={STATUS[u.status].status}>{STATUS[u.status].label}</StatusChip>
      ),
    },
    {
      key: 'lastLoginAt',
      header: 'Last sign-in',
      sortable: true,
      mono: true,
      render: (u) => formatDateTime(u.lastLoginAt),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (u) => {
        const self = u.id === me?.id;
        return (
          <span className="inline-flex gap-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setEditing(u)}
              aria-label={`Edit ${u.name}`}
            >
              Edit
            </Button>
            {u.status === 'invited' && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setInviting(u)}
                aria-label={`Resend invite to ${u.name}`}
              >
                Resend invite
              </Button>
            )}
            {self ? (
              // Same width as the Deactivate button, so Edit lines up with the other rows.
              // `invisible` hides it from screen readers and the tab order too.
              <span
                aria-hidden="true"
                className="invisible inline-flex h-8 items-center border px-3 text-sm font-medium"
              >
                Deactivate
              </span>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setToggling(u)}
                aria-label={`${u.status === 'deactivated' ? 'Reactivate' : 'Deactivate'} ${u.name}`}
              >
                {u.status === 'deactivated' ? 'Reactivate' : 'Deactivate'}
              </Button>
            )}
          </span>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="relative w-full min-w-0 sm:w-auto sm:max-w-xs sm:flex-1">
          <span className="sr-only">Search users</span>
          <Search
            className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or email"
            className={`${filterClass} w-full pl-9`}
          />
        </label>
        <label className="flex flex-col text-2xs text-muted">
          Role
          <select className={filterClass} value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">All roles</option>
            {roleOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-2xs text-muted">
          Status
          <select
            className={filterClass}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="invited">Invite pending</option>
            <option value="deactivated">Deactivated</option>
          </select>
        </label>
        <Button className="ml-auto" onClick={() => setInviting({})}>
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Invite user
        </Button>
      </div>

      <Panel>
        <DataTable
          caption="Users"
          columns={columns}
          rows={rows}
          loading={users.isLoading}
          error={users.error ? errorMessage(users.error) : null}
          onRetry={users.refetch}
          emptyTitle={filtered ? 'No users match' : 'No users yet'}
          emptyDescription={
            filtered ? 'Try another search or filter.' : 'Invite your team to get started.'
          }
        />
        {users.hasNextPage && (
          <div className="flex justify-center border-t p-3">
            <Button
              variant="secondary"
              size="sm"
              loading={users.isFetchingNextPage}
              onClick={() => users.fetchNextPage()}
            >
              Load more
            </Button>
          </div>
        )}
      </Panel>

      {/* Mounted only while open and keyed per target, so form and request state start fresh. */}
      {inviting && (
        <InviteModal
          key={inviting.id ?? 'new'}
          open
          onOpenChange={(open) => !open && setInviting(null)}
          plantOptions={plantOptions}
          initial={inviting.id ? inviting : null}
        />
      )}
      {editing && (
        <EditUserModal
          key={editing.id}
          user={editing}
          onClose={() => setEditing(null)}
          plantOptions={plantOptions}
          isSelf={editing.id === me?.id}
        />
      )}
      {toggling && (
        <StatusModal key={toggling.id} user={toggling} onClose={() => setToggling(null)} />
      )}
    </div>
  );
}
