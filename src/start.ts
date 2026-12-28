// The route that starts a sign-in.

import { Access, startSignIn } from '@billfold/server';
import type { SignInSession } from '@billfold/server';
import { z } from 'zod';
import { giveUrl, redirect, refuse } from './answers';
import type { FindOwner } from './contract';
import { writeCookie } from './cookie';
import { readOwner } from './owner';
import { closePending, toInstant } from './saved';
import { createSecret, sha256 } from './secrets';
import { choose } from './settings';
import type { Chosen, Context } from './settings';
import { findOwn } from './sign-ins';

/** As long as a session of core. */
const PENDING_SECONDS = 3600;
const SECOND_MS = 1000;

const Query = z.object({
  access: Access,
  signInId: z.string().exactOptional(),
});

/** What the user asked for, checked. */
interface Wanted extends z.infer<typeof Query> {
  /** The host's name of the connector. */
  readonly connector: string;
  readonly ownerId: string;
}

/** Whether the owner has the sign-in to renew, and with this connector. */
async function canRenew(
  context: Context,
  { signInId, ownerId, connector }: Wanted,
): Promise<boolean> {
  if (signInId === undefined) {
    return true;
  }
  const saved = await findOwn(context, { ownerId, signInId });
  return saved?.data.connector === connector;
}

interface Started {
  readonly wanted: Wanted;
  readonly state: string;
  readonly session: SignInSession;
}

/** Saves the pending sign-in. Gives the cookie for the browser. */
async function savePending(
  context: Context,
  { wanted, state, session }: Started,
): Promise<string> {
  const { store, clock } = context;
  const value = createSecret();
  // The store gets only the hash, so a copy of the database lets nobody finish a sign-in.
  const id = sha256(state);
  const data = {
    layout: 1,
    ...wanted,
    session,
    browser: sha256(value),
  } as const;
  await store.addPending({
    id,
    expiresAt: toInstant(clock.now() + PENDING_SECONDS * SECOND_MS),
    data: closePending(context, id, data),
  });
  return writeCookie(context, {
    pendingId: id,
    value,
    seconds: PENDING_SECONDS,
  });
}

interface Going {
  readonly wanted: Wanted;
  readonly chosen: Chosen;
  readonly wantsJson: boolean;
}

/** Sends the user to the accounting system. */
async function send(
  context: Context,
  { wanted, chosen, wantsJson }: Going,
): Promise<Response> {
  const state = createSecret();
  const started = await startSignIn({
    ...chosen,
    ...context.services,
    access: wanted.access,
    redirectUri: `${context.baseUrl}/callback`,
    state,
  });
  if (!started.ok) {
    const { code } = started.error;
    context.logger.error('sign_in_not_started', {
      connector: wanted.connector,
      code,
    });
    return refuse('internal');
  }
  const { url, session } = started.value;
  const cookie = await savePending(context, { wanted, state, session });
  return wantsJson ? giveUrl(url, cookie) : redirect(url, cookie);
}

/** Answers `POST /sign-in/<name>`. */
export async function start(
  context: Context,
  request: Request,
  { name, findOwner }: { readonly name: string; readonly findOwner: FindOwner },
): Promise<Response> {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return refuse('permission_denied');
  }
  const ownerId = await readOwner(findOwner);
  if (ownerId === undefined) {
    return refuse('auth_required');
  }
  const query = Query.safeParse(
    Object.fromEntries(new URL(request.url).searchParams),
  );
  if (!query.success) {
    return refuse('validation_failed');
  }
  const wanted = { ...query.data, connector: name, ownerId };
  const chosen = await choose(context, name, ownerId);
  if (chosen === undefined || !(await canRenew(context, wanted))) {
    return refuse('not_found');
  }
  const wantsJson =
    request.headers.get('accept')?.includes('application/json') === true;
  return await send(context, { wanted, chosen, wantsJson });
}
