// Keeps alive the sign-ins that nobody uses.

import { format } from 'node:util';
import { refreshSignIn } from '@billfold/server';
import type {
  ErrorCode,
  Instant,
  SavedCredentials,
  UpdateCredentials,
} from '@billfold/server';
import type { StoredSignIn } from './contract';
import { updaterOf } from './refresh';
import { change, openSignIn, readSignIn, toInstant } from './saved';
import type { Saved } from './saved';
import { dueAfterLook, inAnHour } from './schedule';
import { choose } from './settings';
import type { Context } from './settings';

/** How many sign-ins are refreshed at once. */
const AT_ONCE = 10;

type Outcome = ErrorCode | 'ok';

interface Tried {
  readonly outcome: Outcome;
  /** The credentials that were given to core last. Undefined when it did not ask for them. */
  readonly credentials: SavedCredentials | undefined;
}

async function tryRefresh(
  context: Context,
  { row, data }: Saved,
): Promise<Tried> {
  const chosen = await choose(context, data.connector, row.ownerId);
  if (chosen === undefined) {
    return { outcome: 'config_invalid', credentials: undefined };
  }
  let credentials: SavedCredentials | undefined;
  const update = updaterOf(context, row.id);
  const updateCredentials: UpdateCredentials = async refresh =>
    await update(async saved => {
      credentials = saved;
      return await refresh(saved);
    });
  const { services } = context;
  const result = await refreshSignIn({
    ...chosen,
    ...services,
    updateCredentials,
  });
  return { outcome: result.ok ? 'ok' : result.error.code, credentials };
}

async function tryAndLog(context: Context, saved: Saved): Promise<Tried> {
  const { id: signInId } = saved.row;
  try {
    const tried = await tryRefresh(context, saved);
    if (tried.outcome !== 'ok') {
      const { outcome: code } = tried;
      context.logger.warn('sign_in_not_refreshed', { signInId, code });
    }
    return tried;
  } catch (error) {
    const told = { signInId, error: format('%s', error) };
    context.logger.error('sign_in_refresh_failed', told);
    return { outcome: 'internal', credentials: undefined };
  }
}

/** Tells the host first and saves it then, so that the host is told at least once. */
async function end(
  context: Context,
  { id: signInId, ownerId }: StoredSignIn,
  refused: SavedCredentials,
): Promise<void> {
  // The user may have signed in again since the credentials were refused.
  const saved = await readSignIn(context, signInId);
  if (saved?.data.credentials !== refused) {
    return;
  }
  try {
    await context.onSignInEnded({ ownerId, signInId });
  } catch (error) {
    const told = { signInId, error: format('%s', error) };
    context.logger.error('on_sign_in_ended_failed', told);
    return;
  }
  await change(context, signInId, ({ data }) =>
    data.credentials === refused
      ? { data: { ...data, status: 'ended' }, dueAt: undefined }
      : undefined,
  );
}

/** One that cannot be read, for example because its key is missing, does not hold up the others. */
function openOrLog(context: Context, row: StoredSignIn): Saved | undefined {
  try {
    return openSignIn(context, row);
  } catch (error) {
    const told = { signInId: row.id, error: format('%s', error) };
    context.logger.error('sign_in_not_readable', told);
    return undefined;
  }
}

async function lookAt(
  context: Context,
  row: StoredSignIn,
  until: Instant,
): Promise<void> {
  const saved = openOrLog(context, row);
  if (saved === undefined) {
    return;
  }
  const { outcome, credentials } = await tryAndLog(context, saved);
  if (outcome === 'auth_required') {
    if (credentials !== undefined) {
      await end(context, row, credentials);
    }
    return;
  }
  const now = context.clock.now();
  await change(context, row.id, ({ row: { dueAt }, data }) => {
    if (dueAt === undefined || (outcome === 'ok' && dueAt > until)) {
      return undefined;
    }
    return {
      data,
      dueAt:
        outcome === 'ok' ? dueAfterLook(data.credentials, now) : inAnHour(now),
    };
  });
}

/** Refreshes the sign-ins that are due, and removes the pending ones that are over. */
export async function refreshDue(context: Context): Promise<void> {
  const { store, clock } = context;
  const now = toInstant(clock.now());
  await store.removeExpired(now);
  const seen = new Set<string>();
  let rows = await store.listDue(now, AT_ONCE);
  while (rows.length > 0) {
    for (const { id } of rows) {
      seen.add(id);
    }
    await Promise.all(
      rows.map(async row => {
        await lookAt(context, row, now);
      }),
    );
    // One that is still due, because the host could not be told, waits for the next run.
    const next = await store.listDue(now, AT_ONCE + seen.size);
    rows = next.filter(({ id }) => !seen.has(id)).slice(0, AT_ONCE);
  }
}
