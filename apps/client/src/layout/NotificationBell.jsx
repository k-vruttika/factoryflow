import * as Menu from '@radix-ui/react-dropdown-menu';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { useSelector } from 'react-redux';
import { cn } from '../lib/cn.js';
import { formatDateTime } from '../lib/format.js';
import { selectAuthStatus } from '../store/authSlice.js';
import {
  useGetUnreadCountQuery,
  useListNotificationsQuery,
  useMarkAllReadMutation,
  useMarkReadMutation,
} from '../store/maintenanceApi.js';

export const SEVERITY_DOT = {
  info: 'border border-muted',
  warning: 'bg-text/60',
  critical: 'bg-bottleneck',
};

const itemClass =
  'flex cursor-pointer select-none items-start gap-2 rounded px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface2';

/**
 * The bell (module 17): unread count (orange only when something critical is unread), the
 * latest notifications, mark one or all read, and a link to the notification centre.
 */
export default function NotificationBell() {
  const navigate = useNavigate();
  const online = useSelector(selectAuthStatus) === 'authenticated';
  const { data: unread } = useGetUnreadCountQuery(undefined, { skip: !online });
  const list = useListNotificationsQuery({ limit: 8 }, { skip: !online });
  const [markRead] = useMarkReadMutation();
  const [markAll, markAllState] = useMarkAllReadMutation();
  const total = unread?.total ?? 0;
  const label = total ? `Notifications, ${total} unread` : 'Notifications';

  function open(n) {
    if (!n.read) markRead(n.id);
    if (n.link) navigate(n.link);
  }

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={label}
        className="relative flex h-10 w-10 items-center justify-center rounded text-muted hover:bg-surface2 hover:text-text"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {total > 0 && (
          <span
            aria-hidden="true"
            className={cn(
              'absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[10px] font-semibold leading-none',
              unread.critical ? 'bg-bottleneck text-bg' : 'bg-text text-bg',
            )}
          >
            {total > 99 ? '99+' : total}
          </span>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={6}
          className="z-50 w-96 animate-fade-in rounded-md border bg-surface p-1 text-text"
        >
          <div className="flex items-center justify-between px-2 py-2">
            <p className="text-sm font-medium">Notifications</p>
            <button
              type="button"
              onClick={() => markAll()}
              disabled={!total || markAllState.isLoading}
              className="flex items-center gap-1 text-2xs text-muted hover:text-text disabled:opacity-50"
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Mark all read
            </button>
          </div>
          <Menu.Separator className="my-1 h-px bg-border" />
          {list.isLoading ? (
            <p className="px-2 py-3 text-sm text-muted">Loading…</p>
          ) : (list.data?.data ?? []).length === 0 ? (
            <p className="px-2 py-3 text-sm text-muted">Nothing new.</p>
          ) : (
            list.data.data.map((n) => (
              <Menu.Item key={n.id} className={itemClass} onSelect={() => open(n)}>
                <span
                  aria-hidden="true"
                  className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', SEVERITY_DOT[n.severity])}
                />
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate', !n.read && 'font-semibold')}>
                    {n.title}
                    {!n.read && <span className="sr-only"> (unread)</span>}
                  </span>
                  {n.body && <span className="block truncate text-2xs text-muted">{n.body}</span>}
                  <span className="block font-mono text-2xs text-muted">
                    {formatDateTime(n.createdAt)}
                  </span>
                </span>
              </Menu.Item>
            ))
          )}
          <Menu.Separator className="my-1 h-px bg-border" />
          <Menu.Item className={itemClass} onSelect={() => navigate('/notifications')}>
            View all notifications
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
