import { NavLink, useMatch } from 'react-router-dom';
import { Factory } from 'lucide-react';
import { navFor } from '../app/pages.js';
import { useCurrentUser } from '../auth/hooks.js';
import { Tooltip } from '../components/ui';
import { cn } from '../lib/cn.js';

/**
 * Icon sidebar at 760 px and up; below that it becomes a horizontal strip above the top bar.
 * From 1440 px (2xl) there is room for page names, so it widens and shows them in task groups;
 * narrower, it stays an icon rail and each icon shows its name in a tooltip.
 */
export default function Sidebar() {
  const user = useCurrentUser();
  // Only the pages this role may open (SYNOPSIS 6.1); the routes are guarded too.
  const groups = navFor(user?.role);
  return (
    <nav
      aria-label="Primary"
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-b bg-surface p-2 nav:sticky nav:top-0 nav:h-screen nav:w-16 nav:flex-col nav:items-center nav:overflow-y-auto nav:overflow-x-visible nav:border-b-0 nav:border-r 2xl:w-60 2xl:items-stretch 2xl:px-3"
    >
      <div className="flex shrink-0 items-center gap-2 nav:mb-2 2xl:px-1">
        <span
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-text text-bg"
          aria-hidden="true"
        >
          <Factory className="h-5 w-5" />
        </span>
        <span className="hidden truncate font-bold 2xl:inline">FactoryFlow</span>
      </div>
      {groups.map((group) => (
        <section
          key={group.id}
          aria-labelledby={`nav-${group.id}`}
          className="contents 2xl:mt-3 2xl:block"
        >
          <h2
            id={`nav-${group.id}`}
            className="sr-only 2xl:not-sr-only 2xl:mb-1 2xl:block 2xl:px-2 2xl:text-2xs 2xl:font-medium 2xl:uppercase 2xl:tracking-wider 2xl:text-muted"
          >
            {group.title}
          </h2>
          <ul className="contents 2xl:block 2xl:space-y-0.5">
            {group.pages.map((page) => (
              <li key={page.id} className="contents 2xl:block">
                <NavItem page={page} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

function NavItem({ page: { path, title, icon: Icon } }) {
  // Worked out here, not in a NavLink className function: the tooltip trigger (Radix Slot)
  // merges className as a string, which turned that function into its source text.
  const isActive = Boolean(useMatch({ path, end: path === '/' }));
  return (
    // The tooltip only matters while names are hidden (below 2xl).
    <Tooltip content={title} side="right" className="2xl:hidden">
      <NavLink
        to={path}
        end={path === '/'}
        aria-label={title}
        className={cn(
          'relative flex h-10 w-10 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-surface2 hover:text-text',
          '2xl:h-9 2xl:w-full 2xl:justify-start 2xl:gap-3 2xl:px-2 2xl:text-sm',
          isActive && 'bg-surface2 text-text 2xl:font-medium',
        )}
      >
        {isActive && (
          <span
            aria-hidden="true"
            className="absolute bottom-0 left-2 right-2 h-0.5 rounded bg-text nav:bottom-2 nav:left-0 nav:right-auto nav:top-2 nav:h-auto nav:w-0.5"
          />
        )}
        <Icon className="h-5 w-5 shrink-0 2xl:h-4 2xl:w-4" aria-hidden="true" />
        <span className="hidden truncate 2xl:inline">{title}</span>
      </NavLink>
    </Tooltip>
  );
}
