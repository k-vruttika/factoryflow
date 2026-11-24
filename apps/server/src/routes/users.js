import { Router } from 'express';
import mongoose from 'mongoose';
import {
  PERMISSIONS,
  USER_STATUSES,
  idParamsSchema,
  updateUserSchema,
  userListQuerySchema,
} from '@factoryflow/shared';
import { conflict, notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Invite, Plant, User, toUserDto } from '../models/index.js';
import { diff, writeAudit } from '../services/audit.js';
import { revokeAllForUser } from '../services/sessions.js';

export const USERS_MOUNT = '/users';

const snapshot = (u) => ({
  name: u.name,
  role: u.role,
  plantId: String(u.plantId),
  status: u.status,
});

function actionFor(changes) {
  if (changes.status === USER_STATUSES.DEACTIVATED) return 'user.deactivate';
  if (changes.status === USER_STATUSES.ACTIVE) return 'user.reactivate';
  if (changes.role) return 'user.roleChange';
  return 'user.update';
}

export function createUsersRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), requireRole(PERMISSIONS.MANAGE_USERS), plantScope);

  router.get('/', validate({ query: userListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, role, status, plantId } = req.valid.query;
    const filter = {};
    if (role) filter.role = role;
    if (status) filter.status = status;
    if (q) filter.$or = [{ name: containsRegex(q) }, { email: containsRegex(q) }];
    const page = await paginate(User.scoped(req.plantScope, { plantId }), {
      filter,
      sort,
      limit,
      cursor,
      map: toUserDto,
    });
    res.json(page);
  });

  router.get('/:id', validate({ params: idParamsSchema }), async (req, res) => {
    const user = await User.scoped(req.plantScope).findById(req.valid.params.id).lean();
    if (!user) throw notFound('User not found');
    res.json({ user: toUserDto(user) });
  });

  async function update(req, changes) {
    const user = await User.scoped(req.plantScope).findById(req.valid.params.id);
    if (!user) throw notFound('User not found');

    const self = String(user._id) === req.user.id;
    if (self && (changes.role !== undefined || changes.status !== undefined)) {
      throw conflict('You cannot change your own role or status. Ask another admin.');
    }
    if (changes.status === USER_STATUSES.ACTIVE && user.status === USER_STATUSES.INVITED) {
      throw conflict('This user has not accepted their invite yet. Resend the invite instead.');
    }
    if (changes.plantId && !(await Plant.scoped(req.plantScope).exists({ _id: changes.plantId }))) {
      throw notFound('Plant not found');
    }

    const before = snapshot(user);
    // Deactivating someone who never accepted cancels their invite; they stay deactivated.
    const cancelInvite =
      changes.status === USER_STATUSES.DEACTIVATED && user.status === USER_STATUSES.INVITED;
    Object.assign(user, changes);
    const after = snapshot(user);
    const changed = diff(before, after);
    if (Object.keys(changed.after).length === 0) return user;

    await mongoose.connection.transaction(async (session) => {
      await user.save({ session });
      if (cancelInvite) {
        await Invite.updateMany(
          { userId: user._id, usedAt: null, revokedAt: null },
          { $set: { revokedAt: new Date() } },
          { session },
        );
      }
      await writeAudit(
        req,
        {
          action: actionFor(changed.after),
          entityType: 'user',
          entityId: user._id,
          plantId: user.plantId,
          summary: `${req.user.email} updated ${user.email}: ${Object.keys(changed.after).join(', ')}`,
          ...changed,
        },
        { session },
      );
    });
    if (changes.status === USER_STATUSES.DEACTIVATED) {
      await revokeAllForUser(user._id, 'deactivated');
    }
    return user;
  }

  router.patch(
    '/:id',
    validate({ params: idParamsSchema, body: updateUserSchema }),
    async (req, res) => {
      res.json({ user: toUserDto(await update(req, req.valid.body)) });
    },
  );

  /** Users are never hard-deleted (audit entries point at them): DELETE deactivates. */
  router.delete('/:id', validate({ params: idParamsSchema }), async (req, res) => {
    res.json({ user: toUserDto(await update(req, { status: USER_STATUSES.DEACTIVATED })) });
  });

  return router;
}
