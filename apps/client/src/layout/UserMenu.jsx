import * as Menu from '@radix-ui/react-dropdown-menu';
import { LogOut, MonitorSmartphone } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ROLE_LABELS } from '@factoryflow/shared';
import { useCurrentUser } from '../auth/hooks.js';
import { useLogoutMutation } from '../store/api.js';
import { useToast } from '../components/ui';

export const initialsOf = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || '?';

const itemClass =
  'flex cursor-pointer select-none items-center gap-2 rounded px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface2';

/** Avatar in the top bar: who is signed in, their role, sessions and sign out. */
export default function UserMenu() {
  const user = useCurrentUser();
  const navigate = useNavigate();
  const [logout, { isLoading }] = useLogoutMutation();
  const { toast } = useToast();
  if (!user) return null;
  const roleLabel = ROLE_LABELS[user.role] ?? user.role;

  async function signOut() {
    await logout();
    toast({ title: 'Signed out' });
    navigate('/login', { replace: true });
  }

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`Account menu for ${user.name}, ${roleLabel}`}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border bg-surface2 text-sm font-medium hover:bg-border"
      >
        <span aria-hidden="true">{initialsOf(user.name)}</span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={6}
          className="z-50 w-64 animate-fade-in rounded-md border bg-surface p-1 text-text"
        >
          <div className="px-2 py-2">
            <p className="truncate text-sm font-medium">{user.name}</p>
            <p className="text-2xs text-muted">{roleLabel}</p>
            <p className="truncate font-mono text-2xs text-muted">{user.email}</p>
          </div>
          <Menu.Separator className="my-1 h-px bg-border" />
          <Menu.Item className={itemClass} onSelect={() => navigate('/account/sessions')}>
            <MonitorSmartphone className="h-4 w-4 text-muted" aria-hidden="true" />
            My sessions
          </Menu.Item>
          <Menu.Item className={itemClass} disabled={isLoading} onSelect={signOut}>
            <LogOut className="h-4 w-4 text-muted" aria-hidden="true" />
            Log out
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
