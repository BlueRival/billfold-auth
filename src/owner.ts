import { BillfoldUsageError } from '@billfold/server';
import { z } from 'zod';
import type { FindOwner } from './contract';

const OwnerId = z.string().min(1).max(255).optional();

/** Asks the host who is signed in to it. */
export async function readOwner(
  findOwner: FindOwner,
): Promise<string | undefined> {
  const owner = OwnerId.safeParse(await findOwner());
  if (!owner.success) {
    throw new BillfoldUsageError(
      'The id of an owner is a text of 1 to 255 characters, or undefined when nobody is signed in.',
    );
  }
  return owner.data;
}
