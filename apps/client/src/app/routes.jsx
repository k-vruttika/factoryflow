import { lazy, useEffect } from 'react';
import { useRouteError } from 'react-router-dom';
import { PERMISSIONS } from '@factoryflow/shared';
import { ErrorState, Panel } from '../components/ui';
import AppShell from '../layout/AppShell.jsx';
import { reportError } from '../lib/monitoring.js';
import { AuthBootstrap, PublicOnly, RequireAuth, RequirePermission } from '../auth/guards.jsx';
import AdminAudit, { AdminIndex } from '../pages/AdminAudit.jsx';
import AuthLayout from '../pages/auth/AuthLayout.jsx';
import { pages } from './pages.js';

const guarded = (permission, element) => (
  <RequirePermission permission={permission}>{element}</RequirePermission>
);

// Each page is its own chunk, loaded on first visit (AppShell provides the Suspense skeleton).
const pageRoutes = pages
  .filter(({ id }) => id !== 'admin-audit')
  .map(({ id, path, load, permission }) => {
    const Page = lazy(load);
    return { id, path, element: guarded(permission, <Page />) };
  });

const LineDesignerEditor = lazy(() => import('../pages/LineDesignerEditor.jsx'));
const ProductForm = lazy(() => import('../pages/products/ProductForm.jsx'));
const RunDetail = lazy(() => import('../pages/simulations/RunDetail.jsx'));
const Trace = lazy(() => import('../pages/Trace.jsx'));
const Notifications = lazy(() => import('../pages/Notifications.jsx'));
const CompareRuns = lazy(() => import('../pages/simulations/CompareRuns.jsx'));
const Scenarios = lazy(() => import('../pages/simulations/Scenarios.jsx'));
const ScenarioEditor = lazy(() => import('../pages/simulations/ScenarioEditor.jsx'));
const UsersAdmin = lazy(() => import('../pages/admin/UsersAdmin.jsx'));
const PlantsAdmin = lazy(() => import('../pages/admin/PlantsAdmin.jsx'));
const AuditLog = lazy(() => import('../pages/admin/AuditLog.jsx'));
const Sessions = lazy(() => import('../pages/account/Sessions.jsx'));
const DevUi = lazy(() => import('../pages/DevUi.jsx'));
const NotFound = lazy(() => import('../pages/NotFound.jsx'));
const Login = lazy(() => import('../pages/auth/Login.jsx'));
const ForgotPassword = lazy(() => import('../pages/auth/ForgotPassword.jsx'));
const ResetPassword = lazy(() => import('../pages/auth/ResetPassword.jsx'));
const AcceptInvite = lazy(() => import('../pages/auth/AcceptInvite.jsx'));

const P = PERMISSIONS;

/** Renders inside the shell, so a failing page (or chunk) does not take the navigation down. */
export function RouteError() {
  const error = useRouteError();
  useEffect(() => reportError(error), [error]);
  return (
    <Panel>
      <ErrorState
        title="This page failed to load"
        message="Try again, or pick another page from the sidebar."
        details={error?.message}
        onRetry={() => window.location.reload()}
      />
    </Panel>
  );
}

export const routes = [
  {
    element: <AuthBootstrap />,
    children: [
      // Signed-out pages
      {
        element: <AuthLayout />,
        errorElement: <RouteError />,
        children: [
          {
            path: '/login',
            element: (
              <PublicOnly>
                <Login />
              </PublicOnly>
            ),
          },
          {
            path: '/forgot-password',
            element: (
              <PublicOnly>
                <ForgotPassword />
              </PublicOnly>
            ),
          },
          // Reachable while signed in too: links arrive by email.
          { path: '/reset-password', element: <ResetPassword /> },
          { path: '/accept-invite', element: <AcceptInvite /> },
        ],
      },
      // Signed-in app
      {
        element: (
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        ),
        children: [
          {
            errorElement: <RouteError />,
            children: [
              ...pageRoutes,
              {
                path: '/line-designer/:lineId',
                element: guarded(P.VIEW_DASHBOARDS, <LineDesignerEditor />),
              },
              { path: '/products/new', element: guarded(P.DESIGN_LINES, <ProductForm />) },
              // The page a batch QR code opens (module 15).
              { path: '/trace/:batchId', element: guarded(P.VIEW_DASHBOARDS, <Trace />) },
              // Everyone signed in has their own notifications (module 17).
              { path: '/notifications', element: <Notifications /> },
              {
                path: '/simulation-runs/runs/:runId',
                element: guarded(P.RUN_SIMULATIONS, <RunDetail />),
              },
              {
                path: '/simulation-runs/compare',
                element: guarded(P.RUN_SIMULATIONS, <CompareRuns />),
              },
              {
                path: '/simulation-runs/scenarios',
                element: guarded(P.RUN_SIMULATIONS, <Scenarios />),
              },
              {
                path: '/simulation-runs/scenarios/:scenarioId',
                element: guarded(P.RUN_SIMULATIONS, <ScenarioEditor />),
              },
              {
                path: '/products/:productId',
                element: guarded(P.VIEW_DASHBOARDS, <ProductForm />),
              },
              {
                id: 'admin-audit',
                path: '/admin',
                element: guarded([P.MANAGE_USERS, P.VIEW_AUDIT], <AdminAudit />),
                children: [
                  { index: true, element: <AdminIndex /> },
                  { path: 'users', element: guarded(P.MANAGE_USERS, <UsersAdmin />) },
                  { path: 'plants', element: guarded(P.MANAGE_USERS, <PlantsAdmin />) },
                  { path: 'audit', element: guarded(P.VIEW_AUDIT, <AuditLog />) },
                ],
              },
              { path: '/account/sessions', element: <Sessions /> },
              { path: '/dev/ui', element: <DevUi /> },
              { path: '*', element: <NotFound /> },
            ],
          },
        ],
      },
    ],
  },
];
