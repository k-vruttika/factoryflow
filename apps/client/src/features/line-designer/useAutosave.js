import { useCallback, useEffect, useRef, useState } from 'react';
import { lineDesignSchema } from '@factoryflow/shared';
import { useSaveLineMutation } from '../../store/factoryApi.js';
import { errorMessage } from '../../store/api.js';
import { sameDoc, toDoc } from './model.js';

export const AUTOSAVE_DELAY_MS = 1000;

/**
 * Debounced autosave with optimistic concurrency.
 *
 * status: 'saved' | 'pending' (unsaved edits waiting for the debounce) | 'saving' |
 *         'invalid' (the design breaks a rule; not sent) | 'error' (request failed) |
 *         'conflict' (someone else saved first; see `conflict`)
 *
 * `base` is the last design known to be on the server, `version` its version. A 409 stops
 * saving and exposes { theirs (line), base, mine } so the page can merge or reload: it calls
 * `reset(theirs)` and loads the merged (or their) design, which the next effect then saves.
 */
export function useAutosave({ lineId, doc, enabled, delay = AUTOSAVE_DELAY_MS }) {
  const [saveLine] = useSaveLineMutation();
  const [status, setStatus] = useState('saved');
  const [message, setMessage] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [savedAt, setSavedAt] = useState(null);
  const [version, setVersion] = useState(null);

  const baseRef = useRef(null);
  const versionRef = useRef(null);
  const docRef = useRef(doc);
  const inFlight = useRef(false);
  const timer = useRef(null);
  const blocked = useRef(false); // true while a conflict is open
  const urgent = useRef(false); // next change saves without the debounce (after a merge)
  docRef.current = doc;

  const save = useCallback(async () => {
    clearTimeout(timer.current);
    if (inFlight.current || blocked.current || !lineId) return;
    const snapshot = docRef.current;
    if (!snapshot || sameDoc(snapshot, baseRef.current)) {
      setStatus('saved');
      return;
    }
    inFlight.current = true;
    setStatus('saving');
    const result = await saveLine({ id: lineId, version: versionRef.current, ...snapshot });
    inFlight.current = false;
    if (result.data) {
      // Compare later edits with what was sent, not the server echo, so trimming on the
      // server does not trigger endless re-saves.
      baseRef.current = snapshot;
      versionRef.current = result.data.line.version;
      setVersion(result.data.line.version);
      setSavedAt(result.data.line.updatedAt);
      setMessage(null);
      if (sameDoc(docRef.current, snapshot)) setStatus('saved');
      else {
        setStatus('pending');
        timer.current = setTimeout(() => save(), delay);
      }
      return;
    }
    const { error } = result;
    if (error?.status === 409 && error.data?.error?.details?.current) {
      blocked.current = true;
      setStatus('conflict');
      setMessage(error.data.error.message);
      setConflict({
        theirs: error.data.error.details.current,
        base: baseRef.current,
        mine: snapshot,
      });
      return;
    }
    setStatus('error');
    setMessage(errorMessage(error, 'Could not save. Your changes are kept here.'));
  }, [lineId, saveLine, delay]);

  /**
   * Start from a line fresh from the server (first load, reload, import). With
   * { saveNext: true } (merge) the design loaded next is saved at once, and the status reads
   * "pending" until then rather than "saved".
   */
  const reset = useCallback((line, { saveNext = false } = {}) => {
    urgent.current = saveNext;
    clearTimeout(timer.current);
    blocked.current = false;
    baseRef.current = toDoc(line);
    versionRef.current = line.version;
    setVersion(line.version);
    setSavedAt(line.updatedAt);
    setConflict(null);
    setMessage(null);
    setStatus(saveNext ? 'pending' : 'saved');
  }, []);

  // Schedule a save when the design changes.
  useEffect(() => {
    if (!enabled || !doc || baseRef.current === null || blocked.current) return undefined;
    if (sameDoc(doc, baseRef.current)) {
      urgent.current = false;
      if (!inFlight.current) setStatus('saved');
      return undefined;
    }
    const parsed = lineDesignSchema.safeParse(doc);
    if (!parsed.success) {
      clearTimeout(timer.current);
      setStatus('invalid');
      setMessage(parsed.error.issues[0]?.message ?? 'The design is not valid');
      return undefined;
    }
    setMessage(null);
    if (!inFlight.current) setStatus('pending');
    clearTimeout(timer.current);
    const wait = urgent.current ? 0 : delay;
    urgent.current = false;
    timer.current = setTimeout(() => save(), wait);
    return () => clearTimeout(timer.current);
  }, [doc, enabled, save, delay]);

  // Leaving the page: warn while edits are unsaved, and send pending edits on unmount.
  const statusRef = useRef(status);
  statusRef.current = status;
  useEffect(() => {
    const warn = (e) => {
      if (['pending', 'saving', 'error', 'invalid', 'conflict'].includes(statusRef.current)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      if (statusRef.current === 'pending') save();
    };
  }, [save]);

  return { status, message, conflict, savedAt, version, reset, retry: save };
}
