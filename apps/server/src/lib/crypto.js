import { createHash, randomBytes } from 'node:crypto';

/** 256-bit random token, base64url (43 chars). Used for refresh, invite and reset tokens. */
export const randomToken = () => randomBytes(32).toString('base64url');

/** Tokens are stored only as SHA-256 hashes, so a database leak does not leak live tokens. */
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');
