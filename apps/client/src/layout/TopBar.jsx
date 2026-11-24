import { Bell, Search } from 'lucide-react';
import { useDispatch } from 'react-redux';
import { IconButton, Tooltip } from '../components/ui';
import { paletteToggled } from '../store/uiSlice.js';
import Breadcrumb from './Breadcrumb.jsx';
import HealthDot from './HealthDot.jsx';
import ThemeToggle from './ThemeToggle.jsx';
import { shortcutLabel } from './shortcut.js';

export default function TopBar() {
  const dispatch = useDispatch();
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-surface px-4">
      <Breadcrumb />
      <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-2">
        {/* The search box opens the command palette (Ctrl/Cmd+K). */}
        <button
          type="button"
          onClick={() => dispatch(paletteToggled(true))}
          aria-label="Search pages and commands"
          className="flex h-10 min-w-0 items-center gap-2 rounded border bg-bg px-3 text-sm text-muted hover:text-text sm:w-64"
        >
          <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden flex-1 truncate text-left sm:inline">Search or jump to…</span>
          <kbd className="hidden rounded border px-1.5 font-mono text-2xs sm:inline">
            {shortcutLabel()}
          </kbd>
        </button>
        <HealthDot />
        <ThemeToggle />
        {/* TODO(later phase): notification feed and unread badge. */}
        <Tooltip content="Notifications">
          <IconButton label="Notifications">
            <Bell className="h-5 w-5" aria-hidden="true" />
          </IconButton>
        </Tooltip>
        {/* TODO(auth phase): real user, menu with profile and sign out. */}
        <span
          role="img"
          aria-label="Signed-in user"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border bg-surface2 text-sm font-medium"
        >
          FF
        </span>
      </div>
    </header>
  );
}
