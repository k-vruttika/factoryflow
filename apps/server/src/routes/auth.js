import { Router } from 'express';
import mongoose from 'mongoose';
import {
  ERROR_CODES,
  PERMISSIONS,
  USER_STATUSES,
  acceptInviteSchema,
  forgotPasswordSchema,
  inviteSchema,
  loginSchema,
  resetPasswordSchema,
  sessionParamsSchema,
  tokenParamsSchema,
  updateMeSchema,
} from '@factoryflow/shared';
import {
  AppError,
  conflict,
  forbidden,
  invalidLink,
  notFound,
  unauthenticated,
} from '../errors.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  Invite,
  Line,
  PasswordReset,
  Plant,
  RefreshToken,
  User,
  toUserDto,
} from '../models/index.js';
import { diff, writeAudit } from '../services/audit.js';
import { hashPassword, verifyPassword } from '../services/passwords.js';
import {
  REFRESH_COOKIE,
  familyOfToken,
  listSessions,
  refreshCookieOptions,
  revokeAllForUser,
  revokeFamily,
  rotateRefreshToken,
  signAccessToken,
  startSession,
} from '../services/sessions.js';

export const AUTH_MOUNT = '/auth';

const clientMeta = (req) => ({ userAgent: req.get('user-agent'), ip: req.ip });

export function createAuthRouter({ config, mailer, limiters }) {
  const router = Router();
  const auth = requireAuth(config);
  const cookieOptions = refreshCookieOptions(config);
  // clearCookie must match name, path and flags, but not maxAge.
  const clearOptions = { ...cookieOptions, maxAge: undefined };

  function sendAuth(res, status, user, session) {
    res.cookie(REFRESH_COOKIE, session.raw, cookieOptions);
    res.status(status).json({
      accessToken: signAccessToken(config, user, session.family),
      expiresIn: Math.floor(config.ACCESS_TOKEN_TTL / 1000),
      user: toUserDto(user),
    });
  }
  const clearCookie = (res) => res.clearCookie(REFRESH_COOKIE, clearOptions);

  /** Mail failures must not fail the request; the admin can resend, the user can retry. */
  function deliver(req, promise) {
    return Promise.resolve(promise)
      .then(() => true)
      .catch((err) => {
        req.log?.error({ err: err.message }, 'Email delivery failed');
        return false;
      });
  }

  // ---------- login / refresh / logout ----------

  router.post('/login', limiters.auth, validate({ body: loginSchema }), async (req, res) => {
    const { email, password } = req.valid.body;
    const user = await User.findOne({ email }).select('+passwordHash');
    const ok = await verifyPassword(config, password, user?.passwordHash);
    if (!ok || user.status === USER_STATUSES.INVITED) {
      throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS, 'Email or password is incorrect');
    }
    // The password was right, so it is safe to say why sign-in is refused.
    if (user.status === USER_STATUSES.DEACTIVATED) {
      throw forbidden('This account has been deactivated. Contact your administrator.');
    }
    user.lastLoginAt = new Date();
    await user.save();
    sendAuth(res, 200, user, await startSession(config, user._id, clientMeta(req)));
  });

  router.post('/refresh', limiters.refresh, async (req, res) => {
    const raw = req.cookies?.[REFRESH_COOKIE];
    if (!raw) throw unauthenticated('No active session');

    const result = await rotateRefreshToken(config, raw, clientMeta(req));
    if (result.status === 'reused') {
      clearCookie(res);
      req.log?.warn(
        { family: result.family, userId: String(result.userId) },
        'Refresh token reuse',
      );
      const owner = await User.findById(result.userId, { plantId: 1 }).lean();
      await writeAudit(
        req,
        {
          action: 'auth.refreshTokenReuse',
          entityType: 'session',
          entityId: result.userId,
          plantId: owner?.plantId ?? null,
          summary: 'A used refresh token was replayed; the whole session was revoked',
          after: { family: result.family },
        },
        { actorId: result.userId },
      );
      throw new AppError(
        401,
        ERROR_CODES.TOKEN_REUSED,
        'This session was ended for your security. Sign in again.',
      );
    }
    if (result.status !== 'ok') {
      clearCookie(res);
      throw unauthenticated('Your session has expired. Sign in again.');
    }

    const user = await User.findById(result.userId);
    if (!user || user.status !== USER_STATUSES.ACTIVE) {
      await revokeFamily(result.family, 'deactivated');
      clearCookie(res);
      throw unauthenticated('Your session has ended. Sign in again.');
    }
    sendAuth(res, 200, user, result);
  });

  router.post('/logout', async (req, res) => {
    const raw = req.cookies?.[REFRESH_COOKIE];
    if (raw) {
      const token = await familyOfToken(raw);
      if (token) await revokeFamily(token.family, 'logout');
    }
    clearCookie(res);
    res.status(204).end();
  });

  // ---------- current user (self-service: any signed-in user, limited to themselves) ----------

  router.get('/me', auth, plantScope, async (req, res) => {
    const user = await User.findById(req.user.id);
    res.json({ user: toUserDto(user) });
  });

  router.patch('/me', auth, plantScope, validate({ body: updateMeSchema }), async (req, res) => {
    const user = await User.findById(req.user.id);
    const before = { name: user.name };
    const lineId = req.valid.body.preferredLineId;
    if (lineId && !(await Line.exists({ _id: lineId, plantId: user.plantId }))) {
      throw notFound('Line not found');
    }
    Object.assign(user, req.valid.body);
    await user.save();
    if (req.valid.body.name && req.valid.body.name !== before.name) {
      await writeAudit(req, {
        action: 'user.update',
        entityType: 'user',
        entityId: user._id,
        plantId: user.plantId,
        summary: `${user.email} renamed themselves`,
        ...diff(before, { name: user.name }),
      });
    }
    res.json({ user: toUserDto(user) });
  });

  // ---------- sessions ----------

  router.get('/sessions', auth, plantScope, async (req, res) => {
    res.json({ data: await listSessions(req.user.id, req.sessionId) });
  });

  /** End every session except this one. */
  router.delete('/sessions', auth, plantScope, async (req, res) => {
    await revokeAllForUser(req.user.id, 'remote', { exceptFamily: req.sessionId });
    res.status(204).end();
  });

  router.delete(
    '/sessions/:id',
    auth,
    plantScope,
    validate({ params: sessionParamsSchema }),
    async (req, res) => {
      const { id } = req.valid.params;
      // userId in the filter: you can only end your own sessions.
      const result = await RefreshToken.updateMany(
        { family: id, userId: req.user.id, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: 'remote' } },
      );
      if (result.modifiedCount === 0) throw notFound('Session not found');
      if (id === req.sessionId) clearCookie(res);
      res.status(204).end();
    },
  );

  // ---------- invites ----------

  router.post(
    '/invite',
    auth,
    requireRole(PERMISSIONS.MANAGE_USERS),
    plantScope,
    validate({ body: inviteSchema }),
    async (req, res) => {
      const { email, name, role, plantId } = req.valid.body;
      const plant = await Plant.scoped(req.plantScope).findById(plantId).lean();
      if (!plant) throw notFound('Plant not found');

      const existing = await User.findOne({ email });
      if (existing && existing.status !== USER_STATUSES.INVITED) {
        throw conflict('A user with this email already exists');
      }

      const raw = randomToken();
      const expiresAt = new Date(Date.now() + config.INVITE_TOKEN_TTL);
      let user;
      await mongoose.connection.transaction(async (session) => {
        const before = existing
          ? { name: existing.name, role: existing.role, plantId: String(existing.plantId) }
          : null;
        if (existing) {
          Object.assign(existing, { name, role, plantId });
          user = await existing.save({ session });
          await Invite.updateMany(
            { userId: user._id, usedAt: null, revokedAt: null },
            { $set: { revokedAt: new Date() } },
            { session },
          );
        } else {
          [user] = await User.create([{ email, name, role, plantId, status: 'invited' }], {
            session,
          });
        }
        await Invite.create(
          [
            {
              userId: user._id,
              plantId,
              email,
              tokenHash: sha256(raw),
              expiresAt,
              invitedBy: req.user.id,
            },
          ],
          { session },
        );
        await writeAudit(
          req,
          {
            action: existing ? 'user.reinvite' : 'user.invite',
            entityType: 'user',
            entityId: user._id,
            plantId,
            summary: `${req.user.email} invited ${email} as ${role}`,
            before,
            after: { email, name, role, plantId: String(plantId), status: 'invited' },
          },
          { session },
        );
      });

      const link = `${config.APP_URL}/accept-invite?token=${raw}`;
      const emailSent = await deliver(
        req,
        mailer.sendInvite({
          to: email,
          name,
          link,
          inviterName: req.user.name,
          plantName: plant.name,
          expiresAt,
        }),
      );
      res
        .status(201)
        .json({ user: toUserDto(user), emailSent, expiresAt: expiresAt.toISOString() });
    },
  );

  async function findOpenInvite(raw) {
    return Invite.findOne({
      tokenHash: sha256(raw),
      usedAt: null,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    }).lean();
  }

  /** Public: lets the accept page greet the invitee before they choose a password. */
  router.get(
    '/invites/:token',
    limiters.auth,
    validate({ params: tokenParamsSchema }),
    async (req, res) => {
      const invite = await findOpenInvite(req.valid.params.token);
      const user = invite && (await User.findById(invite.userId).lean());
      if (!user || user.status !== USER_STATUSES.INVITED) throw invalidLink();
      const plant = await Plant.findById(invite.plantId, { name: 1 }).lean();
      res.json({
        email: user.email,
        name: user.name,
        role: user.role,
        plantName: plant?.name ?? null,
        expiresAt: invite.expiresAt.toISOString(),
      });
    },
  );

  router.post(
    '/accept-invite',
    limiters.auth,
    validate({ body: acceptInviteSchema }),
    async (req, res) => {
      const { token, password, name } = req.valid.body;
      const passwordHash = await hashPassword(config, password); // slow; outside the transaction
      let user;
      await mongoose.connection.transaction(async (session) => {
        const now = new Date();
        // Claiming the invite is the single-use guarantee: only one request can flip usedAt.
        const invite = await Invite.findOneAndUpdate(
          { tokenHash: sha256(token), usedAt: null, revokedAt: null, expiresAt: { $gt: now } },
          { $set: { usedAt: now } },
          { session },
        );
        if (!invite) throw invalidLink();
        user = await User.findById(invite.userId).session(session);
        if (!user || user.status !== USER_STATUSES.INVITED) throw invalidLink();
        Object.assign(user, {
          passwordHash,
          passwordChangedAt: now,
          status: USER_STATUSES.ACTIVE,
          lastLoginAt: now,
          ...(name && { name }),
        });
        await user.save({ session });
        await writeAudit(
          req,
          {
            action: 'user.activate',
            entityType: 'user',
            entityId: user._id,
            plantId: user.plantId,
            summary: `${user.email} accepted their invite`,
            before: { status: 'invited' },
            after: { status: 'active' },
          },
          { session, actorId: user._id },
        );
      });
      sendAuth(res, 201, user, await startSession(config, user._id, clientMeta(req)));
    },
  );

  // ---------- password reset ----------

  /** Always 202 with the same body, whether or not the email exists. */
  router.post(
    '/forgot-password',
    limiters.auth,
    validate({ body: forgotPasswordSchema }),
    async (req, res) => {
      const user = await User.findOne({ email: req.valid.body.email }).lean();
      if (user?.status === USER_STATUSES.ACTIVE) {
        const raw = randomToken();
        const expiresAt = new Date(Date.now() + config.RESET_TOKEN_TTL);
        await PasswordReset.updateMany(
          { userId: user._id, usedAt: null, revokedAt: null },
          { $set: { revokedAt: new Date() } },
        );
        await PasswordReset.create({
          userId: user._id,
          tokenHash: sha256(raw),
          expiresAt,
          requestedIp: req.ip ?? null,
        });
        // Not awaited: the slow SMTP round trip would reveal that the account exists.
        deliver(
          req,
          mailer.sendPasswordReset({
            to: user.email,
            name: user.name,
            link: `${config.APP_URL}/reset-password?token=${raw}`,
            expiresAt,
          }),
        );
      }
      res.status(202).json({
        message: 'If an account exists for that email, a reset link is on its way.',
      });
    },
  );

  router.post(
    '/reset-password',
    limiters.auth,
    validate({ body: resetPasswordSchema }),
    async (req, res) => {
      const { token, password } = req.valid.body;
      const passwordHash = await hashPassword(config, password);
      const now = new Date();
      const reset = await PasswordReset.findOneAndUpdate(
        { tokenHash: sha256(token), usedAt: null, revokedAt: null, expiresAt: { $gt: now } },
        { $set: { usedAt: now } },
      );
      if (!reset) throw invalidLink();
      const user = await User.findById(reset.userId);
      if (!user || user.status !== USER_STATUSES.ACTIVE) throw invalidLink();

      user.passwordHash = passwordHash;
      user.passwordChangedAt = now;
      await user.save();
      // A reset signs out every device, in case the old password was stolen.
      await revokeAllForUser(user._id, 'password-reset');
      await PasswordReset.updateMany(
        { userId: user._id, usedAt: null, revokedAt: null },
        { $set: { revokedAt: now } },
      );
      await writeAudit(
        req,
        {
          action: 'user.passwordReset',
          entityType: 'user',
          entityId: user._id,
          plantId: user.plantId,
          summary: `${user.email} reset their password`,
        },
        { actorId: user._id },
      );
      clearCookie(res);
      res.status(204).end();
    },
  );

  return router;
}
