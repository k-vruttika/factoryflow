import { ROLES, hasAnyPermission } from '@factoryflow/shared';

/** Where each role lands after signing in (SYNOPSIS 11.5). */
export const ROLE_HOME = Object.freeze({
  [ROLES.ADMIN]: '/admin/users', // users, invites, sessions and audit log
  [ROLES.PLANT_MANAGER]: '/', // the full Command Center
  [ROLES.OPERATOR]: '/simulation-runs', // their machine, its queue and the current run
  [ROLES.QC_INSPECTOR]: '/qc-station', // reject rate, inspection form, recent fails
  [ROLES.MAINTENANCE_TECH]: '/maintenance', // assigned work orders and machine health
});

export const homeFor = (role) => ROLE_HOME[role] ?? '/';

const AUTH_PAGES = ['/login', '/forgot-password', '/reset-password', '/accept-invite'];

/**
 * Where to go after sign-in: back to the page that sent you to /login, else your role's home.
 * `from` is the location RequireAuth saved in router state.
 */
export function afterLoginPath(from, role) {
  const path = from?.pathname;
  if (!path || path === '/' || AUTH_PAGES.some((p) => path.startsWith(p))) return homeFor(role);
  return `${path}${from.search ?? ''}`;
}

/** `permission` may be a string, an array (any of) or undefined (any signed-in user). */
export const canAccess = (role, permission) => !permission || hasAnyPermission(role, permission);
