import { useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { LogOut } from 'lucide-react';
import { Badge, Button, DataTable, Panel, useToast } from '../../components/ui';
import {
  baseApi,
  errorMessage,
  useListSessionsQuery,
  useRevokeOtherSessionsMutation,
  useRevokeSessionMutation,
} from '../../store/api.js';
import { loggedOut } from '../../store/authSlice.js';
import { describeUserAgent, formatDateTime } from '../../lib/format.js';

/** Every signed-in device for the current user, with remote logout. */
export default function Sessions() {
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { toast } = useToast();
  const sessions = useListSessionsQuery();
  const [revoke, revokeState] = useRevokeSessionMutation();
  const [revokeOthers, othersState] = useRevokeOtherSessionsMutation();
  const others = (sessions.data ?? []).filter((s) => !s.current).length;

  async function end(session) {
    const result = await revoke(session.id);
    if (result.error) {
      toast({
        title: 'Could not log out that session',
        description: errorMessage(result.error),
        tone: 'alert',
      });
      return;
    }
    if (session.current) {
      dispatch(loggedOut());
      dispatch(baseApi.util.resetApiState());
      navigate('/login', { replace: true });
    } else {
      toast({ title: `Logged out ${describeUserAgent(session.userAgent)}` });
    }
  }

  async function endOthers() {
    const result = await revokeOthers();
    if (!result.error) toast({ title: 'Logged out of every other session' });
  }

  const columns = [
    {
      key: 'device',
      nowrap: true,
      header: 'Device',
      render: (s) => (
        <span className="flex items-center gap-2">
          {describeUserAgent(s.userAgent)}
          {s.current && <Badge tone="good">This device</Badge>}
        </span>
      ),
    },
    { key: 'ip', header: 'IP address', mono: true, render: (s) => s.ip ?? '—' },
    {
      key: 'createdAt',
      header: 'Signed in',
      mono: true,
      render: (s) => formatDateTime(s.createdAt),
    },
    {
      key: 'lastUsedAt',
      header: 'Last active',
      mono: true,
      render: (s) => formatDateTime(s.lastUsedAt),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (s) => (
        <Button
          size="sm"
          variant="ghost"
          loading={revokeState.isLoading && revokeState.originalArgs === s.id}
          onClick={() => end(s)}
          aria-label={
            s.current ? 'Log out this device' : `Log out ${describeUserAgent(s.userAgent)}`
          }
        >
          Log out
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">My sessions</h1>
          <p className="text-sm text-muted">
            Devices where you are signed in. Log out any you do not recognise.
          </p>
        </div>
        <Button
          variant="secondary"
          disabled={others === 0}
          loading={othersState.isLoading}
          onClick={endOthers}
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Log out all other sessions
        </Button>
      </div>
      <Panel>
        <DataTable
          caption="Active sessions"
          columns={columns}
          rows={sessions.data}
          loading={sessions.isLoading}
          error={sessions.error ? errorMessage(sessions.error) : null}
          onRetry={sessions.refetch}
          emptyTitle="No active sessions"
        />
      </Panel>
    </div>
  );
}
