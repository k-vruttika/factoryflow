import { z } from 'zod';

/** A 24-hex-character MongoDB ObjectId as a string. */
export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'must be a valid id');

export const idParamsSchema = z.object({ id: objectIdSchema });

/** Cursor pagination query shared by every list endpoint: ?cursor=&limit=&sort=&q= */
export const listQuerySchema = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.string().max(40).optional(),
  q: z.string().trim().max(100).optional(),
});

/** `fields` -> enum of "field" (ascending) and "-field" (descending). */
export const sortSchema = (fields) =>
  z.enum([...fields, ...fields.map((f) => `-${f}`)], {
    error: `sort must be one of ${fields.join(', ')} (prefix - for descending)`,
  });

/** Wraps an item schema in the list response envelope. */
export const listResponseSchema = (item) =>
  z.object({ data: z.array(item), nextCursor: z.string().nullable() });

/** GET /search?q= : the command palette's record search. */
export const searchQuerySchema = z.object({
  q: z.string().trim().min(2, 'Type at least 2 characters').max(60),
});

export const isoDateSchema = z.iso.datetime({ offset: true });
