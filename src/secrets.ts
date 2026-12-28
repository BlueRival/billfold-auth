import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const SECRET_BYTES = 32;

/** 32 random bytes, in letters, digits, "-" and "_". */
export const createSecret = (): string =>
  randomBytes(SECRET_BYTES).toString('base64url');

export const sha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

/** Whether a text has this SHA-256. */
export function matches(text: string, hash: string): boolean {
  const expected = Buffer.from(hash, 'hex');
  const given = Buffer.from(sha256(text), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
