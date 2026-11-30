import { useLocation } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { pages } from '../app/pages.js';

const EXTRA = {
  '/dev/ui': ['Dev', 'Design system'],
  '/account/sessions': ['Account', 'My sessions'],
  '/notifications': ['Notifications'],
  '/admin/users': ['Admin and Audit', 'Users'],
  '/admin/plants': ['Admin and Audit', 'Plants'],
  '/admin/audit': ['Admin and Audit', 'Audit log'],
  '/simulation-runs/scenarios': ['Simulation Runs', 'Scenarios'],
  '/simulation-runs/compare': ['Simulation Runs', 'Compare runs'],
};

function crumbsFor(pathname) {
  if (EXTRA[pathname]) return EXTRA[pathname];
  if (pathname === '/products/new') return ['Products', 'New product'];
  if (pathname.startsWith('/simulation-runs/runs/')) return ['Simulation Runs', 'Run'];
  if (pathname.startsWith('/trace/')) return ['QC Station', 'Trace'];
  if (pathname.startsWith('/simulation-runs/scenarios/')) {
    return ['Simulation Runs', 'Scenarios', 'Scenario'];
  }
  // Detail pages under a sidebar page: /line-designer/:lineId, /products/:productId
  const [, first, detail] = pathname.split('/');
  if (detail) {
    const parent = pages.find((p) => p.path === `/${first}`);
    const labels = { 'line-designer': 'Line', products: 'Product' };
    if (parent && labels[first]) return [parent.title, labels[first]];
  }
  const page = pages.find((p) => p.path === pathname);
  return page ? [page.title] : ['Not found'];
}

export default function Breadcrumb() {
  const { pathname } = useLocation();
  const trail = ['FactoryFlow', ...crumbsFor(pathname)];
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex items-center gap-1 text-sm">
        {trail.map((crumb, i) => {
          const last = i === trail.length - 1;
          return (
            <li
              key={crumb}
              aria-current={last ? 'page' : undefined}
              className={`flex items-center gap-1 ${last ? 'truncate font-medium' : 'hidden text-muted nav:flex'}`}
            >
              {crumb}
              {!last && <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
