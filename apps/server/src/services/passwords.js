import bcrypt from 'bcrypt';

export const hashPassword = (config, password) => bcrypt.hash(password, config.BCRYPT_ROUNDS);

let dummyHash;

/**
 * Compare a password with a stored hash. With no hash (unknown email, or an invite not yet
 * accepted) it still runs one bcrypt compare, so response time does not reveal which emails exist.
 */
export async function verifyPassword(config, password, hash) {
  if (hash) return bcrypt.compare(password, hash);
  dummyHash ??= await bcrypt.hash('timing-equaliser-not-a-password', config.BCRYPT_ROUNDS);
  await bcrypt.compare(password, dummyHash);
  return false;
}
