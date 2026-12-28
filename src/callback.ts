// The route that every accounting system sends the user back to.

import { randomUUID } from 'node:crypto';
import { finishSignIn } from '@billfold/server';
import type { ErrorCode, FinishedSignIn } from '@billfold/server';
import { redirect } from './answers';
import type { FindOwner } from './contract';
import { readCookie, removeCookie } from './cookie';
import { readOwner } from './owner';
import { change, openPending, toRow } from './saved';
import type { Next, PendingData } from './saved';
import { firstDue } from './schedule';
import { matches, sha256 } from './secrets';
import { choose } from './settings';
import type { Context } from './settings';

type Back = { readonly signInId: string } | { readonly error: ErrorCode };

/** The address of the host, with what became of the sign-in. */
function goBack({ returnUrl }: Context, back: Back, cookie?: string): Response {
  const url = new URL(returnUrl);
  for (const [name, value] of Object.entries(back)) {
    url.searchParams.set(name, value);
  }
  return redirect(url.href, cookie);
}

/** Whether the same browser came back, with the same owner when the host names one. */
async function isSameUser(
  request: Request,
  pending: { readonly id: string; readonly data: PendingData },
  findOwner: FindOwner,
): Promise<boolean> {
  const { browser, ownerId } = pending.data;
  const value = readCookie(request.headers.get('cookie'), pending.id);
  if (value === undefined || !matches(value, browser)) {
    return false;
  }
  const owner = await readOwner(findOwner);
  return owner === undefined || owner === ownerId;
}

/** Saves a new sign-in, or puts the new credentials into the one that is renewed. */
async function save(
  context: Context,
  { connector, access, ownerId, signInId }: PendingData,
  { credentials, companies }: FinishedSignIn,
): Promise<Back> {
  const next: Next = {
    data: {
      layout: 1,
      connector,
      access,
      companies,
      status: 'active',
      credentials,
    },
    dueAt: firstDue(credentials, context.clock.now()),
  };
  if (signInId === undefined) {
    const id = randomUUID();
    await context.store.add(toRow(context, { id, ownerId, version: 1 }, next));
    return { signInId: id };
  }
  const isThere = await change(context, signInId, ({ row }) =>
    row.ownerId === ownerId ? next : undefined,
  );
  return isThere ? { signInId } : { error: 'not_found' };
}

async function finish(
  context: Context,
  pending: PendingData,
  callbackParams: Readonly<Record<string, string>>,
): Promise<Back> {
  const chosen = await choose(context, pending.connector, pending.ownerId);
  if (chosen === undefined) {
    return { error: 'not_found' };
  }
  const finished = await finishSignIn({
    ...chosen,
    ...context.services,
    session: pending.session,
    callbackParams,
  });
  if (!finished.ok) {
    const { code } = finished.error;
    const { connector } = pending;
    context.logger.warn('sign_in_not_finished', { connector, code });
    return { error: code };
  }
  return await save(context, pending, finished.value);
}

/** Answers `GET /callback`. */
export async function callback(
  context: Context,
  request: Request,
  findOwner: FindOwner,
): Promise<Response> {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const id = sha256(params['state'] ?? '');
  // Taken out before anything else, so that a callback works once.
  const row = await context.store.takePending(id);
  if (row === undefined || Date.parse(row.expiresAt) <= context.clock.now()) {
    return goBack(context, { error: 'validation_failed' });
  }
  const pending = { id, data: openPending(context, row) };
  const cookie = removeCookie(context, id);
  if (!(await isSameUser(request, pending, findOwner))) {
    return goBack(context, { error: 'permission_denied' }, cookie);
  }
  return goBack(context, await finish(context, pending.data, params), cookie);
}
