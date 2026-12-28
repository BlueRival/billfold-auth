// What the host's own code does with the saved sign-ins.

import {
  connect as openBooks,
  revokeSignIn,
  signInEndsAt,
} from '@billfold/server';
import type {
  Access,
  Company,
  ConnectArguments,
  Connection,
  Instant,
  Result,
} from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import { z } from 'zod';
import { updaterOf } from './refresh';
import { openSignIn } from './saved';
import type { Saved } from './saved';
import { choose } from './settings';
import type { Chosen, Context, SignInRef } from './settings';

const SignInId = z.uuid();

/** A saved sign-in of an owner. */
export interface SignIn {
  readonly signInId: string;
  /** Your name of the connector, from `connectors` of `createAuth`. */
  readonly connector: string;
  readonly access: Access;
  /** The companies that it reaches. */
  readonly companies: readonly Company[];
  /** `ended` when the user has to sign in again. */
  readonly status: 'active' | 'ended';
  /** When it ends if nobody uses it, where the accounting system says. */
  readonly endsAt?: Instant;
}

type Passed = 'companyId' | 'limits' | 'limiter' | 'timeoutMs' | 'onRequest';

export interface ConnectSettings
  extends SignInRef, Pick<ConnectArguments, Passed> {}

function toSignIn({ row, data }: Saved): SignIn {
  const { connector, access, companies, status, credentials } = data;
  const endsAt = status === 'active' ? signInEndsAt(credentials) : undefined;
  return {
    signInId: row.id,
    connector,
    access,
    companies,
    status,
    ...(endsAt === undefined ? {} : { endsAt }),
  };
}

export async function listSignIns(
  context: Context,
  ownerId: string,
): Promise<readonly SignIn[]> {
  const rows = await context.store.list(ownerId);
  return rows.map(row => toSignIn(openSignIn(context, row)));
}

/** The sign-in, if it is this owner's. One of another owner is the same as one that does not exist. */
export async function findOwn(
  context: Context,
  { ownerId, signInId }: SignInRef,
): Promise<Saved | undefined> {
  // The id can come from a request, so a database gets only what can be an id.
  if (!SignInId.safeParse(signInId).success) {
    return undefined;
  }
  const row = await context.store.get(signInId);
  return row?.ownerId === ownerId ? openSignIn(context, row) : undefined;
}

async function chooseFor(
  context: Context,
  { row, data }: Saved,
): Promise<Result<Chosen>> {
  const chosen = await choose(context, data.connector, row.ownerId);
  const message = `createAuth has no connector with the name "${data.connector}".`;
  return chosen === undefined
    ? err(
        createError('config_invalid', {
          issues: [{ path: 'connectors', message }],
        }),
      )
    : ok(chosen);
}

/** Opens a handle to the books of one company, with a saved sign-in. */
export async function connect(
  context: Context,
  { ownerId, signInId, ...passed }: ConnectSettings,
): Promise<Result<Connection>> {
  const saved = await findOwn(context, { ownerId, signInId });
  if (saved === undefined) {
    return err(createError('not_found'));
  }
  const { credentials, status } = saved.data;
  if (status === 'ended') {
    return err(createError('auth_required'));
  }
  const chosen = await chooseFor(context, saved);
  if (!chosen.ok) {
    return chosen;
  }
  return await openBooks({
    ...passed,
    ...chosen.value,
    ...context.services,
    credentials,
    updateCredentials: updaterOf(context, signInId),
  });
}

/** Ends the sign-in at the accounting system, where that is possible. */
async function revoke(context: Context, saved: Saved): Promise<void> {
  const chosen = await chooseFor(context, saved);
  const { credentials } = saved.data;
  const result = chosen.ok
    ? await revokeSignIn({
        ...chosen.value,
        ...context.services,
        credentials,
      })
    : chosen;
  if (!result.ok) {
    const { code } = result.error;
    context.logger.warn('sign_in_not_revoked', {
      signInId: saved.row.id,
      code,
    });
  }
}

/** Ends a sign-in, and removes it whatever the accounting system answers. */
export async function endSignIn(
  context: Context,
  ref: SignInRef,
): Promise<Result<void>> {
  const saved = await findOwn(context, ref);
  if (saved === undefined) {
    return err(createError('not_found'));
  }
  if (saved.data.status === 'active') {
    await revoke(context, saved);
  }
  await context.store.remove(ref.signInId);
  return ok(undefined);
}
