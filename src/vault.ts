// Written from https://nodejs.org/api/crypto.html (createCipheriv, setAAD, getAuthTag) and
// NIST SP 800-38D, section 8.2.2, on a random value of 96 bits for each text.

import {
  createCipheriv,
  createDecipheriv,
  createSecretKey,
  randomBytes,
} from 'node:crypto';
import { BillfoldUsageError } from '@billfold/server';
import { z } from 'zod';

const CIPHER = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const TAG = { authTagLength: TAG_BYTES };

export const Key = z
  .strictObject({
    /** Names the key. It is stored next to each text that the key has closed. */
    id: z.string().regex(/^[\w-]{1,64}$/u),
    /** 32 random bytes as base64 text, for example from `openssl rand -base64 32`. */
    key: z
      .base64()
      .refine(text => Buffer.from(text, 'base64').length === KEY_BYTES, {
        error: 'A key is 32 random bytes, written as base64 text.',
      }),
  })
  .readonly();
export type Key = z.infer<typeof Key>;

// The layout, the id of the key, the random value, and the closed text with its tag.
const Closed = z
  .string()
  .transform(text => text.split('.'))
  .pipe(z.tuple([z.literal('1'), z.string(), z.string(), z.string()]));

/** Closes texts before a store gets them, and opens them again. */
export interface Vault {
  /** `place` names the row. The text opens only with the same place. */
  readonly close: (text: string, place: string) => string;
  readonly open: (closed: string, place: string) => string;
}

/** One key at work. What it has closed is the random value, and the text with its tag. */
interface Lock {
  readonly id: string;
  readonly close: (text: string, place: string) => readonly [string, string];
  readonly open: (iv: string, closed: string, place: string) => string;
}

function createLock({ id, key }: Key): Lock {
  const secret = createSecretKey(Buffer.from(key, 'base64'));
  return {
    id,
    close: (text, place) => {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(CIPHER, secret, iv, TAG);
      cipher.setAAD(Buffer.from(place, 'utf8'));
      const start = cipher.update(text, 'utf8');
      const body = Buffer.concat([start, cipher.final(), cipher.getAuthTag()]);
      return [iv.toString('base64url'), body.toString('base64url')];
    },
    open: (iv, closed, place) => {
      const bytes = Buffer.from(closed, 'base64url');
      const end = Math.max(bytes.length - TAG_BYTES, 0);
      const random = Buffer.from(iv, 'base64url');
      const opener = createDecipheriv(CIPHER, secret, random, TAG);
      opener.setAAD(Buffer.from(place, 'utf8'));
      opener.setAuthTag(bytes.subarray(end));
      const start = opener.update(bytes.subarray(0, end));
      return Buffer.concat([start, opener.final()]).toString('utf8');
    },
  };
}

/** The first key closes. Each of them opens what it has closed. */
export function createVault([newest, ...older]: readonly [
  Key,
  ...(readonly Key[]),
]): Vault {
  const first = createLock(newest);
  const locks = [first, ...older.map(createLock)];
  return {
    close: (text, place) =>
      ['1', first.id, ...first.close(text, place)].join('.'),
    open: (closed, place) => {
      const [, id, iv, text] = Closed.parse(closed);
      const lock = locks.find(one => one.id === id);
      if (lock === undefined) {
        throw new BillfoldUsageError(
          `A sign-in was saved with the key "${id}", which "keys" of createAuth does not have. Add it after the newest key.`,
        );
      }
      return lock.open(iv, text, place);
    },
  };
}
