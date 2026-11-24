import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { Factory } from 'lucide-react';
import { Skeleton } from '../../components/ui';
import ThemeToggle from '../../layout/ThemeToggle.jsx';

/** Shell for the signed-out pages: centred card, brand, theme toggle. */
export default function AuthLayout() {
  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <header className="flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-2">
          <span
            className="flex h-8 w-8 items-center justify-center rounded bg-text text-bg"
            aria-hidden="true"
          >
            <Factory className="h-4 w-4" />
          </span>
          <span className="font-medium">FactoryFlow</span>
        </div>
        <ThemeToggle />
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-4 pb-12 pt-[8vh]">
        <div className="w-full max-w-sm">
          <Suspense
            fallback={
              <div role="status" aria-label="Loading page" className="space-y-3">
                <Skeleton className="h-8 w-1/2" />
                <Skeleton className="h-48 w-full" />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </div>
      </main>
    </div>
  );
}

/** Title, optional lead text and a bordered card for an auth form. */
export function AuthCard({ title, lead, children, footer }) {
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">{title}</h1>
        {lead && <p className="text-sm text-muted">{lead}</p>}
      </div>
      <section className="rounded-md border bg-surface p-5">{children}</section>
      {footer && <div className="text-center text-sm text-muted">{footer}</div>}
    </div>
  );
}

/** Form-level error (server message). Alert colour as a marker; text keeps AA contrast. */
export function FormError({ children }) {
  if (!children) return null;
  return (
    <p
      role="alert"
      className="rounded border border-bottleneck/60 bg-bottleneck/10 px-3 py-2 text-sm"
    >
      {children}
    </p>
  );
}
