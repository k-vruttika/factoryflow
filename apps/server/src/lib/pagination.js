import { badRequest } from '../errors.js';

const DATE_FIELDS = new Set(['createdAt', 'updatedAt', 'lastLoginAt', 'date']);
const COLLATION = { locale: 'en', strength: 2 }; // case-insensitive ordering for names

export function parseSort(sort) {
  const desc = sort.startsWith('-');
  return { field: desc ? sort.slice(1) : sort, dir: desc ? -1 : 1 };
}

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function decode(cursor, field) {
  try {
    const { f, v, id } = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (f !== field || typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) throw new Error();
    return { v: DATE_FIELDS.has(field) && v !== null ? new Date(v) : v, id };
  } catch {
    throw badRequest('Invalid cursor', [{ path: ['cursor'], message: 'cursor does not match' }]);
  }
}

/** Escape user input for a case-insensitive "contains" regex. */
export const containsRegex = (q) => new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

/**
 * Keyset (cursor) pagination over a scoped model. `source` is Model.scoped(scope) or anything
 * with find(filter). Sorted by `sort` then _id, so pages are stable under inserts.
 * Returns { data, nextCursor }.
 */
export async function paginate(
  source,
  // collation: null for $text queries, which only run with the simple collation.
  { filter = {}, sort, limit, cursor, map = (d) => d, collation = COLLATION },
) {
  const { field, dir } = parseSort(sort);
  let where = filter;
  if (cursor) {
    const { v, id } = decode(cursor, field);
    const op = dir === 1 ? '$gt' : '$lt';
    where = {
      $and: [filter, { $or: [{ [field]: { [op]: v } }, { [field]: v, _id: { [op]: id } }] }],
    };
  }
  const docs = await source
    .find(where)
    .sort({ [field]: dir, _id: dir })
    .collation(collation ?? { locale: 'simple' })
    .limit(limit + 1)
    .lean();
  const page = docs.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    docs.length > limit && last
      ? encode({ f: field, v: last[field] ?? null, id: String(last._id) })
      : null;
  return { data: page.map(map), nextCursor };
}
