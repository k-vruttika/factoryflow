import { useCallback } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { themeChosen } from '../store/uiSlice.js';
import { selectAuthStatus } from '../store/authSlice.js';
import { useUpdateMeMutation } from '../store/api.js';

/** Pick a theme: applies it at once, saves it in localStorage and, when signed in, on the profile. */
export function useChooseTheme() {
  const dispatch = useDispatch();
  const signedIn = useSelector(selectAuthStatus) === 'authenticated';
  const [updateMe] = useUpdateMeMutation();
  return useCallback(
    (theme) => {
      dispatch(themeChosen(theme));
      // Best effort: the local choice already applies even if this request fails.
      if (signedIn) updateMe({ themePreference: theme });
    },
    [dispatch, signedIn, updateMe],
  );
}
