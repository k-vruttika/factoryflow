import { useSelector } from 'react-redux';
import { selectCurrentUser } from '../store/authSlice.js';
import { canAccess } from './access.js';

export const useCurrentUser = () => useSelector(selectCurrentUser);

/** True when the signed-in user's role holds the permission (or any of an array). */
export function useCan(permission) {
  const user = useCurrentUser();
  return Boolean(user) && canAccess(user.role, permission);
}
