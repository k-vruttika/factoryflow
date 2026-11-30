import { useCallback, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Set or clear one URL search parameter (filters kept in the URL). It builds on the latest
 * parameters it has set itself, not only on the last render, so two quick changes (period,
 * then line) do not undo each other.
 */
export function useSetSearchParam() {
  const [params, setParams] = useSearchParams();
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  }, [params]);
  return useCallback(
    (key, value) => {
      // set(null) clears every parameter.
      const next = new URLSearchParams(key === null ? '' : latest.current);
      if (key !== null) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      latest.current = next;
      setParams(next, { replace: true });
    },
    [setParams],
  );
}
