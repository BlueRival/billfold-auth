// What the text `data` of a stored row holds. A store never sees it open.

import {
  Access,
  Company,
  Instant,
  SavedCredentials,
  SignInSession,
} from '@billfold/server';
import { z } from 'zod';
import type { StoredPending, StoredSignIn } from './contract';
import type { Context } from './settings';

const PendingData = z
  .strictObject({
    layout: z.literal(1),
    /** The host's name of the connector. */
    connector: z.string(),
    ownerId: z.string(),
    access: Access,
    session: SignInSession,
    /** The SHA-256 of the value in the cookie of the browser that started. */
    browser: z.string(),
    /** The sign-in to renew. */
    signInId: z.string().exactOptional(),
  })
  .readonly();
export type PendingData = z.infer<typeof PendingData>;

const SignInData = z
  .strictObject({
    layout: z.literal(1),
    /** The host's name of the connector. */
    connector: z.string(),
    access: Access,
    companies: z.array(Company).readonly(),
    status: z.enum(['active', 'ended']),
    credentials: SavedCredentials,
    /** Set by the server that refreshes the credentials now. */
    mark: z.string().exactOptional(),
  })
  .readonly();
export type SignInData = z.infer<typeof SignInData>;

/** A saved sign-in with its text open. */
export interface Saved {
  readonly row: StoredSignIn;
  readonly data: SignInData;
}

/** A time as a store gets it. */
export const toInstant = (ms: number): Instant =>
  Instant.parse(new Date(ms).toISOString());

// The id of a row and its owner are part of what the vault checks, so a text that was moved to
// another row does not open.
const pendingPlace = (id: string): string => JSON.stringify(['pending', id]);
const signInPlace = (id: string, ownerId: string): string =>
  JSON.stringify(['sign-in', id, ownerId]);

export function closePending(
  { vault }: Context,
  id: string,
  data: PendingData,
): string {
  return vault.close(JSON.stringify(data), pendingPlace(id));
}

export function openPending(
  { vault }: Context,
  { id, data }: StoredPending,
): PendingData {
  return PendingData.parse(JSON.parse(vault.open(data, pendingPlace(id))));
}

export function openSignIn({ vault }: Context, row: StoredSignIn): Saved {
  const text = vault.open(row.data, signInPlace(row.id, row.ownerId));
  return { row, data: SignInData.parse(JSON.parse(text)) };
}

/** What a sign-in is after a write. Without `dueAt`, `refreshDue` leaves it alone. */
export interface Next {
  readonly data: SignInData;
  readonly dueAt: Instant | undefined;
}

type RowKey = Pick<StoredSignIn, 'id' | 'ownerId' | 'version'>;

export function toRow(
  { vault }: Context,
  { id, ownerId, version }: RowKey,
  { data, dueAt }: Next,
): StoredSignIn {
  return {
    id,
    ownerId,
    version,
    data: vault.close(JSON.stringify(data), signInPlace(id, ownerId)),
    ...(dueAt === undefined ? {} : { dueAt }),
  };
}

export async function readSignIn(
  context: Context,
  id: string,
): Promise<Saved | undefined> {
  const row = await context.store.get(id);
  return row === undefined ? undefined : openSignIn(context, row);
}

/** Writes a sign-in if nobody has written it since it was read. Gives it as it is then. */
export async function write(
  context: Context,
  { row }: Saved,
  next: Next,
): Promise<Saved | undefined> {
  const { id, ownerId, version } = row;
  const changed = toRow(context, { id, ownerId, version: version + 1 }, next);
  return (await context.store.replace(changed, version))
    ? { row: changed, data: next.data }
    : undefined;
}

/**
 * Reads and writes until nobody else writes in between. False when the sign-in is gone, or when
 * `decide` wants no change.
 */
export async function change(
  context: Context,
  id: string,
  decide: (saved: Saved) => Next | undefined,
): Promise<boolean> {
  const decideOn = (found: Saved | undefined): Next | undefined =>
    found === undefined ? undefined : decide(found);
  let saved = await readSignIn(context, id);
  let next = decideOn(saved);
  while (saved !== undefined && next !== undefined) {
    if ((await write(context, saved, next)) !== undefined) {
      return true;
    }
    saved = await readSignIn(context, id);
    next = decideOn(saved);
  }
  return false;
}
