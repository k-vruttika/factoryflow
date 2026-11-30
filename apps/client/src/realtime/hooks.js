import { useCallback, useEffect, useRef, useState } from 'react';
import { SOCKET_EVENTS as E } from '@factoryflow/shared';
import { getSocket, useRealtimeStatus } from './client.js';

/** Listen to a server event while mounted (re-attached when the connection is created). */
export function useRealtimeEvent(event, handler) {
  const status = useRealtimeStatus();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;
    const fn = (payload) => ref.current(payload);
    socket.on(event, fn);
    return () => socket.off(event, fn);
  }, [event, status]);
}

const emitAck = (socket, event, payload) =>
  new Promise((resolve) => {
    socket.timeout(5000).emit(event, payload, (err, reply) => resolve(err ? null : reply));
  });

/** Renew the layout lock this often while editing (the server lets it lapse after 30 s). */
export const LOCK_RENEW_MS = 10_000;

/**
 * Watch a line's room. With `presence`, this user appears in the line's editor list, and while
 * `editing` is true they hold the advisory layout lock (renewed every 10 s, released when
 * editing stops or the page closes).
 *
 * Returns { live, others: users here besides me, lock: held by someone else or null,
 *           saved: the last save by someone else ({ version, by }) or null }.
 */
export function useLineRoom(lineId, { presence = false, editing = false, selfId } = {}) {
  const status = useRealtimeStatus();
  const live = status === 'live';
  const [users, setUsers] = useState([]);
  const [lock, setLock] = useState(null);
  const [saved, setSaved] = useState(null);

  // Join (again after every reconnect) and leave.
  useEffect(() => {
    const socket = getSocket();
    if (!socket || !live || !lineId) return undefined;
    let gone = false;
    emitAck(socket, E.LINE_WATCH, { lineId, presence }).then((reply) => {
      if (gone || !reply?.ok) return;
      setUsers(reply.users ?? []);
      setLock(reply.lock ?? null);
    });
    return () => {
      gone = true;
      socket.emit(E.LINE_UNWATCH, { lineId });
    };
  }, [lineId, presence, live]);

  const forLine = (fn) => (payload) => {
    if (payload?.lineId === lineId) fn(payload);
  };
  useRealtimeEvent(
    E.PRESENCE_JOIN,
    forLine(({ user }) =>
      setUsers((list) => (list.some((u) => u.id === user.id) ? list : [...list, user])),
    ),
  );
  useRealtimeEvent(
    E.PRESENCE_LEAVE,
    forLine(({ user }) => setUsers((list) => list.filter((u) => u.id !== user.id))),
  );
  useRealtimeEvent(E.LAYOUT_LOCKED, forLine(setLock));
  useRealtimeEvent(
    E.LAYOUT_UNLOCKED,
    forLine(({ by }) => setLock((l) => (l && l.by.id === by.id ? null : l))),
  );
  useRealtimeEvent(
    E.LAYOUT_SAVED,
    forLine((p) => {
      if (p.by.id !== selfId) setSaved(p);
    }),
  );

  // Hold the lock while editing.
  const holding = useRef(false);
  const claim = useCallback(async () => {
    const socket = getSocket();
    if (!socket || !lineId) return;
    const reply = await emitAck(socket, E.LAYOUT_EDITING, { lineId });
    if (reply?.ok) holding.current = true;
    else if (reply?.error === 'LOCKED') setLock(reply.lock);
  }, [lineId]);

  useEffect(() => {
    if (!presence || !live || !editing) return undefined;
    claim();
    const timer = setInterval(claim, LOCK_RENEW_MS);
    return () => {
      clearInterval(timer);
      if (holding.current) {
        getSocket()?.emit(E.LAYOUT_RELEASE, { lineId });
        holding.current = false;
      }
    };
  }, [presence, live, editing, claim, lineId]);

  const others = users.filter((u) => u.id !== selfId);
  const lockedByOther = lock && lock.by.id !== selfId ? lock : null;
  return { live, others, lock: lockedByOther, saved, clearSaved: () => setSaved(null) };
}
