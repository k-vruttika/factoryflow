import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { Button, EmptyState, ErrorState, Panel, Skeleton } from '../components/ui';
import { cn } from '../lib/cn.js';
import { formatDateTime } from '../lib/format.js';
import { errorMessage } from '../store/api.js';
import {
  useListNotificationsQuery,
  useMarkAllReadMutation,
  useMarkReadMutation,
} from '../store/maintenanceApi.js';
import { SEVERITY_DOT } from '../layout/NotificationBell.jsx';

const SEVERITY_LABEL = { info: 'Info', warning: 'Warning', critical: 'Critical' };

/** /notifications: the notification centre (module 17). Kept for 30 days. */
export default function Notifications() {
  const navigate = useNavigate();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { data, error, isLoading, refetch } = useListNotificationsQuery({
    limit: 100,
    unread: unreadOnly ? 'true' : undefined,
  });
  const [markRead] = useMarkReadMutation();
  const [markAll, markAllState] = useMarkAllReadMutation();
  const total = data?.unread.total ?? 0;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">Notifications</h1>
        <span className="text-sm text-muted">{total} unread</span>
        <label className="ml-auto flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
            className="h-4 w-4 accent-current"
          />
          Unread only
        </label>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => markAll()}
          disabled={!total}
          loading={markAllState.isLoading}
        >
          <CheckCheck className="h-4 w-4" aria-hidden="true" />
          Mark all read
        </Button>
      </header>
      <Panel padded={false}>
        {isLoading ? (
          <div className="p-4">
            <Skeleton label="Loading notifications" className="h-48" />
          </div>
        ) : error ? (
          <ErrorState
            title="Could not load notifications"
            message={errorMessage(error)}
            onRetry={refetch}
          />
        ) : data.data.length === 0 ? (
          <EmptyState
            icon={Bell}
            title={unreadOnly ? 'Nothing unread' : 'No notifications'}
            description="Breakdowns, assignments, QC holds, low stock and due services show up here."
          />
        ) : (
          <ul className="divide-y" aria-label="Your notifications">
            {data.data.map((n) => (
              <li
                key={n.id}
                className={cn('flex items-start gap-3 px-4 py-3', !n.read && 'bg-surface2/40')}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full',
                    SEVERITY_DOT[n.severity],
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className={cn('text-sm', !n.read && 'font-semibold')}>
                    <span className="sr-only">{SEVERITY_LABEL[n.severity]}: </span>
                    {n.title}
                  </p>
                  {n.body && <p className="text-sm text-muted">{n.body}</p>}
                  <p className="font-mono text-2xs text-muted">{formatDateTime(n.createdAt)}</p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  {n.link && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (!n.read) markRead(n.id);
                        navigate(n.link);
                      }}
                    >
                      Open
                    </Button>
                  )}
                  {!n.read && (
                    <Button size="sm" variant="ghost" onClick={() => markRead(n.id)}>
                      Mark read
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
