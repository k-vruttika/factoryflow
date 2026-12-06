import { NavLink, Navigate, Outlet } from 'react-router-dom';
import { PERMISSIONS } from '@factoryflow/shared';
import { useCurrentUser } from '../auth/hooks.js';
import { canAccess } from '../auth/access.js';
import { cn } from '../lib/cn.js';
import { PageTitle } from '../layout/PageTitle.jsx';

export const ADMIN_TABS = [
  { to: '/admin/users', label: 'Users', permission: PERMISSIONS.MANAGE_USERS },
  { to: '/admin/plants', label: 'Plants', permission: PERMISSIONS.MANAGE_USERS },
  { to: '/admin/audit', label: 'Audit log', permission: PERMISSIONS.VIEW_AUDIT },
];

const tabsFor = (role) => ADMIN_TABS.filter((t) => canAccess(role, t.permission));

/** /admin: sends you to the first tab your role may open. */
export function AdminIndex() {
  const user = useCurrentUser();
  return <Navigate to={tabsFor(user?.role)[0]?.to ?? '/'} replace />;
}

/** Admin and Audit page: tab links over the nested admin routes. */
export default function AdminAudit() {
  const user = useCurrentUser();
  return (
    <div className="space-y-4">
      <PageTitle pageId="admin-audit">Admin and Audit</PageTitle>
      <nav aria-label="Admin sections" className="flex gap-1 overflow-x-auto border-b">
        {tabsFor(user?.role).map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={({ isActive }) =>
              cn(
                '-mb-px whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-sm text-muted transition-colors hover:text-text',
                isActive && 'border-text text-text',
              )
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
