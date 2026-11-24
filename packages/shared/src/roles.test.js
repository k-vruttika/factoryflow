import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PERMISSIONS,
  PERMISSION_MATRIX,
  ROLES,
  ROLE_LABELS,
  ROLE_VALUES,
  hasAnyPermission,
  hasPermission,
  isCrossPlant,
  permissionsFor,
} from './index.js';

const { ADMIN, PLANT_MANAGER, OPERATOR, QC_INSPECTOR, MAINTENANCE_TECH } = ROLES;

// The section 6.1 table, written out row by row so a change to the matrix fails loudly.
const TABLE = {
  manageUsers: [1, 0, 0, 0, 0],
  designLines: [1, 1, 0, 0, 0],
  manageOrders: [1, 1, 0, 0, 0],
  runSimulations: [1, 1, 1, 0, 0],
  approveChanges: [1, 1, 0, 0, 0],
  recordQc: [1, 0, 1, 1, 0],
  handleMaintenance: [1, 1, 0, 0, 1],
  viewDashboards: [1, 1, 1, 1, 1],
  viewAudit: [1, 1, 0, 0, 0],
};
const ORDER = [ADMIN, PLANT_MANAGER, OPERATOR, QC_INSPECTOR, MAINTENANCE_TECH];

test('there are exactly five roles with labels', () => {
  assert.deepEqual(ROLE_VALUES, [
    'admin',
    'plantManager',
    'operator',
    'qcInspector',
    'maintenanceTech',
  ]);
  for (const role of ROLE_VALUES) assert.ok(ROLE_LABELS[role]);
});

test('the permission matrix matches SYNOPSIS section 6.1 exactly', () => {
  assert.deepEqual(Object.keys(PERMISSION_MATRIX).sort(), Object.keys(TABLE).sort());
  for (const [permission, row] of Object.entries(TABLE)) {
    ORDER.forEach((role, i) => {
      assert.equal(hasPermission(role, permission), row[i] === 1, `${role} / ${permission}`);
    });
  }
});

test('unknown roles and permissions are denied', () => {
  assert.equal(hasPermission('superuser', PERMISSIONS.VIEW_DASHBOARDS), false);
  assert.equal(hasPermission(ADMIN, 'launchRockets'), false);
  assert.equal(hasPermission(undefined, undefined), false);
});

test('hasAnyPermission and permissionsFor', () => {
  assert.equal(hasAnyPermission(PLANT_MANAGER, [PERMISSIONS.MANAGE_USERS, 'viewAudit']), true);
  assert.equal(hasAnyPermission(OPERATOR, [PERMISSIONS.MANAGE_USERS, 'viewAudit']), false);
  assert.equal(hasAnyPermission(OPERATOR, PERMISSIONS.RECORD_QC), true);
  assert.deepEqual(permissionsFor(QC_INSPECTOR), ['recordQc', 'viewDashboards']);
});

test('only admins are cross-plant', () => {
  assert.equal(isCrossPlant(ADMIN), true);
  for (const role of ORDER.slice(1)) assert.equal(isCrossPlant(role), false);
});

test('the matrix cannot be mutated at runtime', () => {
  assert.throws(() => PERMISSION_MATRIX.manageUsers.push(OPERATOR));
});
