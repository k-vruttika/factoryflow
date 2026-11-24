/** The five roles (SYNOPSIS section 6.1). Stored on users.role. */
export const ROLES = Object.freeze({
  ADMIN: 'admin',
  PLANT_MANAGER: 'plantManager',
  OPERATOR: 'operator',
  QC_INSPECTOR: 'qcInspector',
  MAINTENANCE_TECH: 'maintenanceTech',
});

export const ROLE_VALUES = Object.freeze(Object.values(ROLES));

export const ROLE_LABELS = Object.freeze({
  [ROLES.ADMIN]: 'Admin',
  [ROLES.PLANT_MANAGER]: 'Plant Manager',
  [ROLES.OPERATOR]: 'Operator',
  [ROLES.QC_INSPECTOR]: 'QC Inspector',
  [ROLES.MAINTENANCE_TECH]: 'Maintenance Tech',
});

/** One permission per row of the section 6.1 capability table. */
export const PERMISSIONS = Object.freeze({
  MANAGE_USERS: 'manageUsers',
  DESIGN_LINES: 'designLines',
  MANAGE_ORDERS: 'manageOrders',
  RUN_SIMULATIONS: 'runSimulations',
  APPROVE_CHANGES: 'approveChanges',
  RECORD_QC: 'recordQc',
  HANDLE_MAINTENANCE: 'handleMaintenance',
  VIEW_DASHBOARDS: 'viewDashboards',
  VIEW_AUDIT: 'viewAudit',
});

export const PERMISSION_LABELS = Object.freeze({
  [PERMISSIONS.MANAGE_USERS]: 'Manage users, plants and roles',
  [PERMISSIONS.DESIGN_LINES]: 'Design lines and machine configuration',
  [PERMISSIONS.MANAGE_ORDERS]: 'Create production orders and schedules',
  [PERMISSIONS.RUN_SIMULATIONS]: 'Run simulations and scenarios',
  [PERMISSIONS.APPROVE_CHANGES]: 'Approve AI and optimiser changes',
  [PERMISSIONS.RECORD_QC]: 'Record QC inspections and rework',
  [PERMISSIONS.HANDLE_MAINTENANCE]: 'Handle maintenance work orders',
  [PERMISSIONS.VIEW_DASHBOARDS]: 'View dashboards and reports',
  [PERMISSIONS.VIEW_AUDIT]: 'View audit log',
});

const P = PERMISSIONS;
const R = ROLES;

/**
 * The permission matrix from SYNOPSIS section 6.1, defined once. The server checks it in
 * requireRole(permission); the client uses it for route guards and navigation.
 */
export const PERMISSION_MATRIX = Object.freeze({
  [P.MANAGE_USERS]: Object.freeze([R.ADMIN]),
  [P.DESIGN_LINES]: Object.freeze([R.ADMIN, R.PLANT_MANAGER]),
  [P.MANAGE_ORDERS]: Object.freeze([R.ADMIN, R.PLANT_MANAGER]),
  [P.RUN_SIMULATIONS]: Object.freeze([R.ADMIN, R.PLANT_MANAGER, R.OPERATOR]),
  [P.APPROVE_CHANGES]: Object.freeze([R.ADMIN, R.PLANT_MANAGER]),
  [P.RECORD_QC]: Object.freeze([R.ADMIN, R.OPERATOR, R.QC_INSPECTOR]),
  [P.HANDLE_MAINTENANCE]: Object.freeze([R.ADMIN, R.PLANT_MANAGER, R.MAINTENANCE_TECH]),
  [P.VIEW_DASHBOARDS]: Object.freeze([
    R.ADMIN,
    R.PLANT_MANAGER,
    R.OPERATOR,
    R.QC_INSPECTOR,
    R.MAINTENANCE_TECH,
  ]),
  [P.VIEW_AUDIT]: Object.freeze([R.ADMIN, R.PLANT_MANAGER]),
});

/** True when `role` holds `permission`. Unknown roles or permissions are denied. */
export function hasPermission(role, permission) {
  return PERMISSION_MATRIX[permission]?.includes(role) ?? false;
}

/** True when `role` holds at least one of `permissions` (a string or an array). */
export function hasAnyPermission(role, permissions) {
  return [].concat(permissions).some((p) => hasPermission(role, p));
}

export const permissionsFor = (role) =>
  Object.values(PERMISSIONS).filter((p) => hasPermission(role, p));

/**
 * Roles that see every plant. Admins manage plants and users across the organisation; every
 * other role is confined to its own plant by the plant-scope helper.
 */
export const CROSS_PLANT_ROLES = Object.freeze([R.ADMIN]);
export const isCrossPlant = (role) => CROSS_PLANT_ROLES.includes(role);
