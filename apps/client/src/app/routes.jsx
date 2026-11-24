import { lazy } from 'react';
import { useRouteError } from 'react-router-dom';
import { ErrorState, Panel } from '../components/ui';
import AppShell from '../layout/AppShell.jsx';
import { pages } from './pages.js';

// Each page is its own chunk, loaded on first visit (AppShell provides the Suspense skeleton).
const pageRoutes = pages.map(({ id, path, load }) => {
  const Page = lazy(load);
  return { id, path, element: <Page /> };
});
const DevUi = lazy(() => import('../pages/DevUi.jsx'));
const NotFound = lazy(() => import('../pages/NotFound.jsx'));

/** Renders inside the shell, so a failing page (or chunk) does not take the navigation down. */
export function RouteError() {
  const error = useRouteError();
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
    element: <AppShell />,
    children: [
      {
        errorElement: <RouteError />,
        children: [
          ...pageRoutes,
          { path: '/dev/ui', element: <DevUi /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
];
