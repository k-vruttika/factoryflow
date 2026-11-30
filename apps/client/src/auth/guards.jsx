import { useEffect } from 'react';
import { useSelector } from 'react-redux';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Factory } from 'lucide-react';
import { Skeleton } from '../components/ui';
import { selectAuthStatus, selectCurrentUser } from '../store/authSlice.js';
import { useRestoreSessionMutation } from '../store/api.js';
import Forbidden from '../pages/Forbidden.jsx';
import { afterLoginPath, canAccess } from './access.js';

function SessionSplash() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg p-4">
      <div className="w-full max-w-sm space-y-3" role="status" aria-label="Restoring your session">
        <div className="flex items-center gap-2 text-muted">
          <Factory className="h-5 w-5" aria-hidden="true" />
          <span className="text-sm">FactoryFlow</span>
        </div>
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  );
}

/** Top of the tree: tries the refresh cookie once, shows a splash until we know who you are. */
export function AuthBootstrap() {
  const status = useSelector(selectAuthStatus);
  const [restore] = useRestoreSessionMutation();
  useEffect(() => {
    if (status === 'unknown') restore();
  }, [status, restore]);
  // Started offline: restore the real session as soon as the network is back.
  useEffect(() => {
    if (status !== 'offline') return undefined;
    const back = () => restore();
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, [status, restore]);
  return status === 'unknown' ? <SessionSplash /> : <Outlet />;
}

/** Signed in (or the last user, offline). Anonymous visitors go to /login and come back. */
const SIGNED_IN = ['authenticated', 'offline'];

/** Signed-in area. Anonymous visitors go to /login and come back afterwards. */
export function RequireAuth({ children }) {
  const status = useSelector(selectAuthStatus);
  const location = useLocation();
  if (!SIGNED_IN.includes(status)) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  return children ?? <Outlet />;
}

/** Route guard by permission (the shared SYNOPSIS 6.1 matrix). Shows 403 inside the shell. */
export function RequirePermission({ permission, children }) {
  const user = useSelector(selectCurrentUser);
  if (!canAccess(user?.role, permission)) return <Forbidden />;
  return children ?? <Outlet />;
}

/** Login and friends: a signed-in user is sent to their home instead. */
export function PublicOnly({ children }) {
  const status = useSelector(selectAuthStatus);
  const user = useSelector(selectCurrentUser);
  const location = useLocation();
  if (SIGNED_IN.includes(status)) {
    return <Navigate to={afterLoginPath(location.state?.from, user?.role)} replace />;
  }
  return children ?? <Outlet />;
}
