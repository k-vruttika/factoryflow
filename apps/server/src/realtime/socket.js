import { Server } from 'socket.io';
import {
  LAYOUT_LOCK_TTL_MS,
  PERMISSIONS,
  SOCKET_EVENTS,
  USER_STATUSES,
  hasAnyPermission,
  lineRefSchema,
  lineWatchSchema,
  roomOf,
} from '@factoryflow/shared';
import { createPlantScope } from '../lib/plant-scope.js';
import { Line, User } from '../models/index.js';
import { isSessionActive, verifyAccessToken } from '../services/sessions.js';
import { ALL_PLANTS, bus } from './bus.js';

const E = SOCKET_EVENTS;

/**
 * Socket.IO (SYNOPSIS 10.4). Clients connect with their access token (`auth: { token }`) and
 * join their plant's room (admins: every plant). They watch a line with `line:watch`, which
 * checks the line is in their plant scope; editors also appear in the line's presence list.
 *
 * Layout lock: an advisory, per-line lock. The first editor to change a layout holds it while
 * they keep editing (renewed by `layout:editing`, expiring LAYOUT_LOCK_TTL_MS after the last
 * change, released on save, leave or disconnect). Others see `layout:locked` and who holds it;
 * saving is still guarded by the line's version (409 on a stale write).
 *
 * Presence and locks live in this process: run one API instance, or add a Socket.IO adapter
 * and shared presence store before scaling out.
 */
export function attachRealtime({ httpServer, config, logger, now = () => Date.now() }) {
  const io = new Server(httpServer, {
    serveClient: false,
    cors: { origin: config.CORS_ORIGINS, credentials: true },
  });

  /** lineId → Map(userId → { user, sockets: Set<socketId> }) */
  const presence = new Map();
  /** lineId → { by: user, until, timer } */
  const locks = new Map();

  const publicUser = (u) => ({ id: u.id, name: u.name, role: u.role });
  const presentUsers = (lineId) =>
    [...(presence.get(lineId)?.values() ?? [])].map((p) => publicUser(p.user));
  const lockDto = (lineId) => {
    const lock = locks.get(lineId);
    return lock
      ? { lineId, by: publicUser(lock.by), until: new Date(lock.until).toISOString() }
      : null;
  };

  function releaseLock(lineId, userId) {
    const lock = locks.get(lineId);
    if (!lock || (userId && lock.by.id !== userId)) return;
    clearTimeout(lock.timer);
    locks.delete(lineId);
    io.to(roomOf.line(lineId)).emit(E.LAYOUT_UNLOCKED, { lineId, by: publicUser(lock.by) });
  }

  function leavePresence(socket, lineId) {
    const users = presence.get(lineId);
    const user = socket.data.user;
    const entry = users?.get(user.id);
    if (!entry || !entry.sockets.delete(socket.id)) return;
    if (entry.sockets.size > 0) return; // still here in another tab
    users.delete(user.id);
    if (users.size === 0) presence.delete(lineId);
    releaseLock(lineId, user.id);
    socket.to(roomOf.line(lineId)).emit(E.PRESENCE_LEAVE, { lineId, user: publicUser(user) });
  }

  // ---- authentication ----

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string' || !token) throw new Error('missing token');
      const claims = verifyAccessToken(config, token);
      const [user, live] = await Promise.all([
        User.findById(claims.sub, { name: 1, role: 1, plantId: 1, status: 1 }).lean(),
        isSessionActive(claims.sid),
      ]);
      if (!user || user.status !== USER_STATUSES.ACTIVE || !live) throw new Error('inactive');
      const u = {
        id: String(user._id),
        name: user.name,
        role: user.role,
        plantId: String(user.plantId),
      };
      socket.data.user = u;
      socket.data.scope = createPlantScope(u);
      socket.data.lines = new Set();
      next();
    } catch {
      const err = new Error('Unauthenticated');
      err.data = { code: 'UNAUTHENTICATED' };
      next(err);
    }
  });

  // ---- connections ----

  io.on('connection', (socket) => {
    const { user, scope } = socket.data;
    socket.join(scope.all ? ALL_PLANTS : roomOf.plant(user.plantId));
    socket.join(roomOf.user(user.id));

    /** Validate a payload and reply through the acknowledgement callback. */
    const handle = (event, schema, fn) =>
      socket.on(event, async (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        const parsed = schema.safeParse(payload ?? {});
        if (!parsed.success) return reply({ ok: false, error: 'VALIDATION_ERROR' });
        try {
          reply(await fn(parsed.data));
        } catch (err) {
          logger?.warn({ err, event }, 'Socket handler failed');
          reply({ ok: false, error: 'INTERNAL_ERROR' });
        }
      });

    handle(E.LINE_WATCH, lineWatchSchema, async ({ lineId, presence: present }) => {
      const line = await Line.scoped(scope).findById(lineId, { _id: 1 }).lean();
      if (!line) return { ok: false, error: 'NOT_FOUND' };
      socket.join(roomOf.line(lineId));
      socket.data.lines.add(lineId);
      if (present) {
        if (!presence.has(lineId)) presence.set(lineId, new Map());
        const users = presence.get(lineId);
        const entry = users.get(user.id);
        if (entry) entry.sockets.add(socket.id);
        else {
          users.set(user.id, { user, sockets: new Set([socket.id]) });
          socket.to(roomOf.line(lineId)).emit(E.PRESENCE_JOIN, { lineId, user: publicUser(user) });
        }
      }
      return { ok: true, users: presentUsers(lineId), lock: lockDto(lineId) };
    });

    handle(E.LINE_UNWATCH, lineRefSchema, async ({ lineId }) => {
      leavePresence(socket, lineId);
      socket.leave(roomOf.line(lineId));
      socket.data.lines.delete(lineId);
      return { ok: true };
    });

    handle(E.LAYOUT_EDITING, lineRefSchema, async ({ lineId }) => {
      if (!presence.get(lineId)?.get(user.id)?.sockets.has(socket.id)) {
        return { ok: false, error: 'NOT_WATCHING' };
      }
      if (!hasAnyPermission(user.role, [PERMISSIONS.DESIGN_LINES])) {
        return { ok: false, error: 'FORBIDDEN' };
      }
      const held = locks.get(lineId);
      if (held && held.by.id !== user.id && held.until > now()) {
        return { ok: false, error: 'LOCKED', lock: lockDto(lineId) };
      }
      const fresh = !held || held.by.id !== user.id;
      if (held) clearTimeout(held.timer);
      const until = now() + LAYOUT_LOCK_TTL_MS;
      const timer = setTimeout(() => releaseLock(lineId), LAYOUT_LOCK_TTL_MS);
      timer.unref?.();
      locks.set(lineId, { by: user, until, timer });
      if (fresh) socket.to(roomOf.line(lineId)).emit(E.LAYOUT_LOCKED, lockDto(lineId));
      return { ok: true, lock: lockDto(lineId) };
    });

    handle(E.LAYOUT_RELEASE, lineRefSchema, async ({ lineId }) => {
      releaseLock(lineId, user.id);
      return { ok: true };
    });

    socket.on('disconnect', () => {
      for (const lineId of socket.data.lines) leavePresence(socket, lineId);
    });
  });

  // ---- events from the services ----

  const forward = ({ rooms, event, payload }) => io.to(rooms).emit(event, payload);
  bus.on('message', forward);

  return {
    io,
    async close() {
      bus.off('message', forward);
      for (const lock of locks.values()) clearTimeout(lock.timer);
      locks.clear();
      presence.clear();
      await io.close();
    },
  };
}
