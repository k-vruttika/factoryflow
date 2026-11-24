import { NavLink } from 'react-router-dom';
import { Factory } from 'lucide-react';
import { pagesFor } from '../app/pages.js';
import { useCurrentUser } from '../auth/hooks.js';
import { Tooltip } from '../components/ui';
import { cn } from '../lib/cn.js';

/** Icon sidebar at 760 px and up; below that it becomes a horizontal strip above the top bar. */
export default function Sidebar() {
  const user = useCurrentUser();
  // Only the pages this role may open (SYNOPSIS 6.1); the routes are guarded too.
  const visible = pagesFor(user?.role);
  return (
    <nav
      aria-label="Primary"
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-b bg-surface p-2 nav:sticky nav:top-0 nav:h-screen nav:w-16 nav:flex-col nav:items-center nav:overflow-y-auto nav:overflow-x-visible nav:border-b-0 nav:border-r"
    >
      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-text text-bg nav:mb-2"
        aria-hidden="true"
      >
        <Factory className="h-5 w-5" />
      </span>
      {visible.map(({ id, path, title, icon: Icon }) => (
        <Tooltip key={id} content={title} side="right">
          <NavLink
            to={path}
            end={path === '/'}
            aria-label={title}
            className={({ isActive }) =>
              cn(
                'relative flex h-10 w-10 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-surface2 hover:text-text',
                isActive && 'bg-surface2 text-text',
              )
            }
          >
            {({ isActive }) => (
              <>
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-2 right-2 h-0.5 rounded bg-text nav:bottom-2 nav:left-0 nav:right-auto nav:top-2 nav:h-auto nav:w-0.5"
                  />
                )}
                <Icon className="h-5 w-5" aria-hidden="true" />
              </>
            )}
          </NavLink>
        </Tooltip>
      ))}
    </nav>
  );
}
