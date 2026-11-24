import jwt from 'jsonwebtoken';
import { USER_STATUSES, hasAnyPermission } from '@factoryflow/shared';
import { forbidden, unauthenticated } from '../errors.js';
import { createPlantScope } from '../lib/plant-scope.js';
import { User } from '../models/index.js';
import { isSessionActive, verifyAccessToken } from '../services/sessions.js';

/**
 * Verifies the Bearer access token, then checks the user is still active and the session has
 * not been revoked (remote logout, reuse detection, password reset). Role and plant are read
 * fresh from the database, so a role change applies on the next request.
 * Sets req.user = { id, name, email, role, plantId } and req.sessionId.
 */
export function requireAuth(config) {
  return async function requireAuthMiddleware(req, _res, next) {
    const header = req.get('authorization') ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) return next(unauthenticated());

    let claims;
    try {
      claims = verifyAccessToken(config, token);
    } catch (err) {
      if (err instanceof jwt.TokenExpiredError) {
        return next(unauthenticated('Access token expired', 'TOKEN_EXPIRED'));
      }
      return next(unauthenticated('Invalid access token'));
    }

    const [user, live] = await Promise.all([
      User.findById(claims.sub, { name: 1, email: 1, role: 1, plantId: 1, status: 1 }).lean(),
      isSessionActive(claims.sid),
    ]);
    if (!user || user.status !== USER_STATUSES.ACTIVE || !live) {
      return next(unauthenticated('Your session has ended. Sign in again.'));
    }
    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
      plantId: String(user.plantId),
    };
    req.sessionId = claims.sid;
    next();
  };
}

/** 403 unless the user's role holds at least one of the permissions (SYNOPSIS 6.1 matrix). */
export function requireRole(...permissions) {
  return function requireRoleMiddleware(req, _res, next) {
    if (!req.user) return next(unauthenticated());
    if (!hasAnyPermission(req.user.role, permissions)) return next(forbidden());
    next();
  };
}

/** Attaches req.plantScope. Use it for every query on plant-owned data: Model.scoped(req.plantScope). */
export function plantScope(req, _res, next) {
  if (!req.user) return next(unauthenticated());
  req.plantScope = createPlantScope(req.user);
  next();
}
