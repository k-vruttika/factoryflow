import { useCallback, useMemo } from 'react';
import { useSelector } from 'react-redux';
import { useSearchParams } from 'react-router-dom';
import { selectCurrentUser } from '../../store/authSlice.js';
import { useUpdateMeMutation } from '../../store/api.js';
import { useListLinesInfiniteQuery } from '../../store/factoryApi.js';

/** The `?line=` value for "All lines" on pages that can aggregate. */
export const ALL_LINES = 'all';

/** The plant's lines (one cached list shared by every page). */
export function useLines() {
  const query = useListLinesInfiniteQuery({ limit: 50 });
  const lines = useMemo(() => query.data?.pages.flatMap((p) => p.data) ?? [], [query.data]);
  return { ...query, lines };
}

/** Line id → name, for tables and feeds that only carry a lineId. */
export function useLineNames() {
  const { lines } = useLines();
  return useMemo(() => {
    const names = new Map(lines.map((l) => [l.id, l.name]));
    return (id) => (id ? (names.get(String(id)) ?? '') : '');
  }, [lines]);
}

/**
 * The line a page shows. `?line=` wins (links and reloads keep it); else the line the user chose
 * last (saved on their profile, so it follows them across pages and sessions); else, on pages
 * that aggregate (`allowAll`), all lines; else the first line.
 *
 * `lineId` is null for "All lines". `setLine(id | ALL_LINES)` updates the URL (other params stay
 * unless `params` replaces them) and remembers the choice.
 */
export function useCurrentLine({ allowAll = false } = {}) {
  const { lines, isLoading, isError, error, refetch } = useLines();
  const [params, setParams] = useSearchParams();
  const user = useSelector(selectCurrentUser);
  const [updateMe] = useUpdateMeMutation();

  // While the lines load, trust the URL and the remembered line (no flash of another line).
  const known = (id) => Boolean(id) && (isLoading || lines.some((l) => l.id === id));
  const asked = params.get('line');
  const preferred = user?.preferredLineId ?? null;
  let lineId;
  if (asked === ALL_LINES && allowAll) lineId = null;
  else if (known(asked)) lineId = asked;
  else if (known(preferred)) lineId = preferred;
  else lineId = allowAll ? null : (lines[0]?.id ?? null);
  const line = lines.find((l) => l.id === lineId) ?? null;

  const setLine = useCallback(
    (id, extra) => {
      const value = id || ALL_LINES;
      setParams(
        (prev) => {
          const next = new URLSearchParams(extra ? undefined : prev);
          if (extra) for (const [k, v] of Object.entries(extra)) if (v) next.set(k, v);
          next.set('line', value);
          return next;
        },
        { replace: true },
      );
      // Best effort: remember it on the profile (null = all lines / no preference).
      const remembered = value === ALL_LINES ? null : value;
      if (user && remembered !== (user.preferredLineId ?? null)) {
        updateMe({ preferredLineId: remembered });
      }
    },
    [setParams, updateMe, user],
  );

  return { lines, line, lineId, setLine, isLoading, isError, error, refetch, allowAll };
}
