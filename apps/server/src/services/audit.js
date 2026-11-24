import { AuditLog } from '../models/index.js';

/** Keep only the fields that changed, so before/after read as a diff. */
export function diff(before, after) {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const b = {};
  const a = {};
  for (const key of keys) {
    const x = before?.[key];
    const y = after?.[key];
    if (JSON.stringify(x) !== JSON.stringify(y)) {
      b[key] = x ?? null;
      a[key] = y ?? null;
    }
  }
  return { before: b, after: a };
}

/**
 * Write one audit entry for a configuration change. `req` supplies the actor, request ID and
 * IP; `actorId` overrides the actor (e.g. a user accepting their own invite).
 */
export async function writeAudit(
  req,
  {
    action,
    entityType,
    entityId = null,
    plantId = null,
    summary = '',
    before = null,
    after = null,
  },
  { session, actorId } = {},
) {
  const [entry] = await AuditLog.create(
    [
      {
        action,
        entityType,
        entityId,
        plantId,
        summary,
        before,
        after,
        userId: actorId ?? req.user?.id ?? null,
        requestId: req.id ?? null,
        ip: req.ip ?? null,
      },
    ],
    { session },
  );
  return entry;
}
