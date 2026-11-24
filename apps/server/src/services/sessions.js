import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { RefreshToken } from '../models/index.js';
import { randomToken, sha256 } from '../lib/crypto.js';

export const REFRESH_COOKIE = 'ff_refresh';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';
const AUDIENCE = 'factoryflow-api';

/** Short-lived access JWT. `sid` is the session (refresh-token family) it belongs to. */
export function signAccessToken(config, user, sid) {
  return jwt.sign(
    { role: user.role, plantId: String(user.plantId), sid },
    config.JWT_ACCESS_SECRET,
    {
      subject: String(user._id ?? user.id),
      expiresIn: Math.floor(config.ACCESS_TOKEN_TTL / 1000),
      issuer: config.JWT_ISSUER,
      audience: AUDIENCE,
      algorithm: 'HS256',
    },
  );
}

/** Throws jsonwebtoken errors (TokenExpiredError, JsonWebTokenError) on a bad token. */
export function verifyAccessToken(config, token) {
  return jwt.verify(token, config.JWT_ACCESS_SECRET, {
    algorithms: ['HS256'],
    issuer: config.JWT_ISSUER,
    audience: AUDIENCE,
  });
}

export function refreshCookieOptions(config) {
  return {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    maxAge: config.REFRESH_TOKEN_TTL,
  };
}

const clip = (value, max) => (value ? String(value).slice(0, max) : null);

/** Start a new session (token family) for `userId`. Returns the raw token for the cookie. */
export async function startSession(config, userId, { userAgent, ip } = {}) {
  const now = new Date();
  const raw = randomToken();
  const doc = await RefreshToken.create({
    userId,
    family: randomUUID(),
    hash: sha256(raw),
    expiresAt: new Date(now.getTime() + config.REFRESH_TOKEN_TTL),
    sessionStartedAt: now,
    lastUsedAt: now,
    userAgent: clip(userAgent, 300),
    ip: clip(ip, 64),
  });
  return { raw, family: doc.family, userId: doc.userId };
}

export function revokeFamily(family, reason) {
  return RefreshToken.updateMany(
    { family, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  );
}

export function revokeAllForUser(userId, reason, { exceptFamily } = {}) {
  const filter = { userId, revokedAt: null };
  if (exceptFamily) filter.family = { $ne: exceptFamily };
  return RefreshToken.updateMany(filter, {
    $set: { revokedAt: new Date(), revokedReason: reason },
  });
}

/**
 * Rotate a refresh token. Results:
 *  - { status: 'ok', raw, family, userId }   new token issued, old one marked rotated
 *  - { status: 'reused', family, userId }    a rotated token came back: family revoked
 *  - { status: 'invalid' }                   unknown, expired, or already revoked
 *
 * The new token is inserted before the old one is claimed, so the family is never without a
 * live token (a parallel API call never sees a gap). Claiming is a conditional update, so two
 * requests racing with the same token cannot both win; the loser is treated as reuse.
 */
export async function rotateRefreshToken(config, raw, { userAgent, ip } = {}) {
  const old = await RefreshToken.findOne({ hash: sha256(raw) }).lean();
  if (!old) return { status: 'invalid' };

  if (old.revokedAt) {
    if (old.revokedReason === 'rotated' || old.revokedReason === 'reuse') {
      await revokeFamily(old.family, 'reuse');
      return { status: 'reused', family: old.family, userId: old.userId };
    }
    return { status: 'invalid' };
  }
  const now = new Date();
  if (old.expiresAt <= now) return { status: 'invalid' };

  const nextRaw = randomToken();
  const next = await RefreshToken.create({
    userId: old.userId,
    family: old.family,
    hash: sha256(nextRaw),
    expiresAt: new Date(now.getTime() + config.REFRESH_TOKEN_TTL),
    sessionStartedAt: old.sessionStartedAt,
    lastUsedAt: now,
    userAgent: clip(userAgent, 300) ?? old.userAgent,
    ip: clip(ip, 64) ?? old.ip,
  });

  const claimed = await RefreshToken.updateOne(
    { _id: old._id, revokedAt: null },
    { $set: { revokedAt: now, revokedReason: 'rotated', replacedBy: next._id } },
  );
  if (claimed.modifiedCount !== 1) {
    // Someone else rotated this exact token in the meantime: a replay.
    await RefreshToken.deleteOne({ _id: next._id });
    await revokeFamily(old.family, 'reuse');
    return { status: 'reused', family: old.family, userId: old.userId };
  }
  return { status: 'ok', raw: nextRaw, family: old.family, userId: old.userId };
}

/** True while the session has a live (unrevoked, unexpired) token. */
export async function isSessionActive(family) {
  return Boolean(
    await RefreshToken.exists({ family, revokedAt: null, expiresAt: { $gt: new Date() } }),
  );
}

export async function listSessions(userId, currentFamily) {
  const tokens = await RefreshToken.find({
    userId,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  })
    .sort({ lastUsedAt: -1 })
    .lean();
  return tokens.map((t) => ({
    id: t.family,
    current: t.family === currentFamily,
    userAgent: t.userAgent ?? null,
    ip: t.ip ?? null,
    createdAt: t.sessionStartedAt.toISOString(),
    lastUsedAt: t.lastUsedAt.toISOString(),
    expiresAt: t.expiresAt.toISOString(),
  }));
}

export async function familyOfToken(raw) {
  const token = await RefreshToken.findOne({ hash: sha256(raw) }, { family: 1, userId: 1 }).lean();
  return token ? { family: token.family, userId: token.userId } : null;
}
