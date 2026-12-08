import {
  Boxes,
  Bot,
  CalendarRange,
  Gauge,
  LayoutDashboard,
  PencilRuler,
  Play,
  ScanSearch,
  ShieldCheck,
  Siren,
  Wrench,
  Box,
  Package,
  FileText,
  TrendingUp,
} from 'lucide-react';
import { PERMISSIONS as P } from '@factoryflow/shared';
import { canAccess } from '../auth/access.js';

// The 12 pages from SYNOPSIS section 11.4, plus Products (module 14) and
// Reports (module 18). `permission` (any of, if an array) guards the route
// and hides the link for roles without it. `purpose` is the plain sentence shown under the
// page title; `concept` is the design note, used only as extra search words in Ctrl+K. `load` is a dynamic import so each page is its own chunk.
export const pages = [
  {
    id: 'command-center',
    group: 'monitor',
    permission: P.VIEW_DASHBOARDS,
    path: '/',
    title: 'Command Center',
    purpose: 'The live picture of a line: output, OEE and the machine holding it back.',
    icon: LayoutDashboard,
    concept: 'KPIs, 3D twin, cause timeline, AI insight',
    load: () => import('../pages/CommandCenter.jsx'),
  },
  {
    id: 'factory-3d',
    group: 'monitor',
    permission: P.VIEW_DASHBOARDS,
    path: '/factory-3d',
    title: '3D Factory',
    purpose: 'Watch every line of the factory play a simulated shift in 3D.',
    icon: Box,
    concept: 'Full-screen twin, floating controls, machine inspector',
    load: () => import('../pages/Factory3D.jsx'),
  },
  {
    id: 'line-designer',
    group: 'build',
    // Everyone may look; editing needs designLines (operators and others get a read-only view).
    permission: P.VIEW_DASHBOARDS,
    path: '/line-designer',
    title: 'Line Designer',
    purpose: 'Lay out each production line: its machines, their order and buffers.',
    icon: PencilRuler,
    concept: 'Canvas with snap grid, palette of machines, presence avatars',
    load: () => import('../pages/LineDesigner.jsx'),
  },
  {
    id: 'products',
    group: 'build',
    permission: P.VIEW_DASHBOARDS,
    path: '/products',
    title: 'Products',
    purpose: 'What you make: fill targets, packaging and quality limits per product.',
    icon: Package,
    concept: 'Liquid, solid and powder product profiles with QC limits',
    load: () => import('../pages/products/ProductsList.jsx'),
  },
  {
    id: 'simulation-runs',
    group: 'simulate',
    permission: P.RUN_SIMULATIONS,
    path: '/simulation-runs',
    title: 'Simulation Runs',
    purpose: 'Simulate shifts on a line, then compare the results.',
    icon: Play,
    concept: 'Run console with live progress, compare up to three runs',
    load: () => import('../pages/SimulationRuns.jsx'),
  },
  {
    id: 'bottleneck-intelligence',
    group: 'simulate',
    permission: P.VIEW_DASHBOARDS,
    path: '/bottleneck-intelligence',
    title: 'Bottleneck Intelligence',
    purpose: 'Which machine slowed the line, when, and why.',
    icon: ScanSearch,
    concept: 'Shift history, cause breakdown, links to source records',
    load: () => import('../pages/BottleneckIntelligence.jsx'),
  },
  {
    id: 'ai-analysis',
    group: 'simulate',
    permission: P.VIEW_DASHBOARDS,
    path: '/ai-analysis',
    title: 'AI Analysis',
    purpose: 'Ask about a run and get fixes proven by re-simulation.',
    icon: Bot,
    concept: 'Chat beside the run, verified vs rejected suggestions',
    load: () => import('../pages/AiAnalysis.jsx'),
  },
  {
    id: 'optimiser',
    group: 'simulate',
    permission: P.RUN_SIMULATIONS,
    path: '/optimiser',
    title: 'Optimiser',
    purpose: 'Find the most profitable machine speeds and buffers, proven by simulation.',
    icon: TrendingUp,
    concept: 'Genetic algorithm wizard, live generation chart, profit per hour',
    load: () => import('../pages/Optimiser.jsx'),
  },
  {
    id: 'orders-schedule',
    group: 'operations',
    permission: P.MANAGE_ORDERS,
    path: '/orders-schedule',
    title: 'Orders and Schedule',
    purpose: 'Plan which orders run on each line, and in what order.',
    icon: CalendarRange,
    concept: 'Gantt board, drag to reschedule, changeover totals',
    load: () => import('../pages/OrdersSchedule.jsx'),
  },
  {
    id: 'inventory',
    group: 'operations',
    permission: P.MANAGE_ORDERS,
    path: '/inventory',
    title: 'Inventory',
    purpose: 'Packaging and materials in stock, and what to reorder.',
    icon: Boxes,
    concept: 'Stock levels as fill bars, reservations, reorder list',
    load: () => import('../pages/Inventory.jsx'),
  },
  {
    id: 'oee-analytics',
    group: 'insights',
    permission: P.VIEW_DASHBOARDS,
    path: '/oee-analytics',
    title: 'OEE Analytics',
    purpose: 'How well the line used its time, and where it lost it.',
    icon: Gauge,
    concept: 'A × P × Q rings, rolling trend, reject Pareto',
    load: () => import('../pages/OeeAnalytics.jsx'),
  },
  {
    id: 'reports',
    group: 'insights',
    permission: P.VIEW_DASHBOARDS,
    path: '/reports',
    title: 'Reports',
    purpose: 'Download OEE and quality reports as PDF or Excel.',
    icon: FileText,
    concept: 'PDF and Excel reports, the weekly email',
    load: () => import('../pages/Reports.jsx'),
  },
  {
    id: 'qc-station',
    group: 'operations',
    permission: P.RECORD_QC,
    path: '/qc-station',
    title: 'QC Station',
    purpose: 'Record quality checks for units of the current batch.',
    icon: ShieldCheck,
    concept: 'Tablet-first, large touch targets, offline badge',
    load: () => import('../pages/QcStation.jsx'),
  },
  {
    id: 'maintenance',
    group: 'operations',
    permission: P.HANDLE_MAINTENANCE,
    path: '/maintenance',
    title: 'Maintenance',
    purpose: 'Track machine repairs and planned servicing.',
    icon: Wrench,
    concept: 'Kanban of work orders, technician load',
    load: () => import('../pages/Maintenance.jsx'),
  },
  {
    id: 'admin-audit',
    group: 'admin',
    permission: [P.MANAGE_USERS, P.VIEW_AUDIT],
    path: '/admin',
    title: 'Admin and Audit',
    purpose: 'Manage users and plants, and see who changed what.',
    icon: Siren,
    concept: 'Users, roles, sessions, searchable audit log with diffs',
    // No `load`: /admin has nested routes (users, plants, audit), declared in routes.jsx.
  },
];

export const getPage = (id) => pages.find((page) => page.id === id);

/** Pages the role may open, in sidebar order (the command palette lists all of them). */
export const pagesFor = (role) => pages.filter((page) => canAccess(role, page.permission));

/** Sidebar sections, in order: they follow the work, from watching the line to admin. */
export const navGroups = [
  { id: 'monitor', title: 'Monitor' },
  { id: 'build', title: 'Build' },
  { id: 'simulate', title: 'Simulate' },
  { id: 'operations', title: 'Operations' },
  { id: 'insights', title: 'Insights' },
  { id: 'admin', title: 'Admin' },
];

/** The sidebar for a role: groups with at least one page, each with its pages. */
export const navFor = (role) => {
  const visible = pagesFor(role).filter((page) => page.group);
  return navGroups
    .map((group) => ({ ...group, pages: visible.filter((page) => page.group === group.id) }))
    .filter((group) => group.pages.length > 0);
};
