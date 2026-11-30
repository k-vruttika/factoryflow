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
} from 'lucide-react';
import { PERMISSIONS as P } from '@factoryflow/shared';
import { canAccess } from '../auth/access.js';

// The 12 pages from SYNOPSIS section 11.4, plus Products (module 14) and
// Reports (module 18). `permission` (any of, if an array) guards the route
// and hides the link for roles without it. `load` is a dynamic import so each page is its own chunk.
export const pages = [
  {
    id: 'command-center',
    permission: P.VIEW_DASHBOARDS,
    path: '/',
    title: 'Command Center',
    icon: LayoutDashboard,
    concept: 'KPIs, 3D twin, cause timeline, AI insight',
    load: () => import('../pages/CommandCenter.jsx'),
  },
  {
    id: 'factory-3d',
    permission: P.VIEW_DASHBOARDS,
    path: '/factory-3d',
    title: '3D Factory',
    icon: Box,
    concept: 'Full-screen twin, floating controls, machine inspector',
    load: () => import('../pages/Factory3D.jsx'),
  },
  {
    id: 'line-designer',
    // Everyone may look; editing needs designLines (operators and others get a read-only view).
    permission: P.VIEW_DASHBOARDS,
    path: '/line-designer',
    title: 'Line Designer',
    icon: PencilRuler,
    concept: 'Canvas with snap grid, palette of machines, presence avatars',
    load: () => import('../pages/LineDesigner.jsx'),
  },
  {
    id: 'products',
    permission: P.VIEW_DASHBOARDS,
    path: '/products',
    title: 'Products',
    icon: Package,
    concept: 'Liquid, solid and powder product profiles with QC limits',
    load: () => import('../pages/products/ProductsList.jsx'),
  },
  {
    id: 'simulation-runs',
    permission: P.RUN_SIMULATIONS,
    path: '/simulation-runs',
    title: 'Simulation Runs',
    icon: Play,
    concept: 'Run console with live progress, compare up to three runs',
    load: () => import('../pages/SimulationRuns.jsx'),
  },
  {
    id: 'bottleneck-intelligence',
    permission: P.VIEW_DASHBOARDS,
    path: '/bottleneck-intelligence',
    title: 'Bottleneck Intelligence',
    icon: ScanSearch,
    concept: 'Shift history, cause breakdown, links to source records',
    load: () => import('../pages/BottleneckIntelligence.jsx'),
  },
  {
    id: 'ai-analysis',
    permission: P.VIEW_DASHBOARDS,
    path: '/ai-analysis',
    title: 'AI Analysis',
    icon: Bot,
    concept: 'Chat beside the run, verified vs rejected suggestions',
    load: () => import('../pages/AiAnalysis.jsx'),
  },
  {
    id: 'orders-schedule',
    permission: P.MANAGE_ORDERS,
    path: '/orders-schedule',
    title: 'Orders and Schedule',
    icon: CalendarRange,
    concept: 'Gantt board, drag to reschedule, changeover totals',
    load: () => import('../pages/OrdersSchedule.jsx'),
  },
  {
    id: 'inventory',
    permission: P.MANAGE_ORDERS,
    path: '/inventory',
    title: 'Inventory',
    icon: Boxes,
    concept: 'Stock levels as fill bars, reservations, reorder list',
    load: () => import('../pages/Inventory.jsx'),
  },
  {
    id: 'oee-analytics',
    permission: P.VIEW_DASHBOARDS,
    path: '/oee-analytics',
    title: 'OEE Analytics',
    icon: Gauge,
    concept: 'A × P × Q rings, rolling trend, reject Pareto',
    load: () => import('../pages/OeeAnalytics.jsx'),
  },
  {
    id: 'reports',
    permission: P.VIEW_DASHBOARDS,
    path: '/reports',
    title: 'Reports',
    icon: FileText,
    concept: 'PDF and Excel reports, the weekly email',
    load: () => import('../pages/Reports.jsx'),
  },
  {
    id: 'qc-station',
    permission: P.RECORD_QC,
    path: '/qc-station',
    title: 'QC Station',
    icon: ShieldCheck,
    concept: 'Tablet-first, large touch targets, offline badge',
    load: () => import('../pages/QcStation.jsx'),
  },
  {
    id: 'maintenance',
    permission: P.HANDLE_MAINTENANCE,
    path: '/maintenance',
    title: 'Maintenance',
    icon: Wrench,
    concept: 'Kanban of work orders, technician load',
    load: () => import('../pages/Maintenance.jsx'),
  },
  {
    id: 'admin-audit',
    permission: [P.MANAGE_USERS, P.VIEW_AUDIT],
    path: '/admin',
    title: 'Admin and Audit',
    icon: Siren,
    concept: 'Users, roles, sessions, searchable audit log with diffs',
    // No `load`: /admin has nested routes (users, plants, audit), declared in routes.jsx.
  },
];

export const getPage = (id) => pages.find((page) => page.id === id);

/** Pages the role may open, in sidebar order. */
export const pagesFor = (role) => pages.filter((page) => canAccess(role, page.permission));
