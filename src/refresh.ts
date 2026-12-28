// One refresh at a time, whichever server asks for it (.agents/decisions.md, "Refreshing").

import { randomBytes } from 'node:crypto';
import type { SavedCredentials, UpdateCredentials } from '@billfold/server';
import { readSignIn, toInstant, write } from './saved';
import type { Next, Saved } from './saved';
import { dueAfterRefresh } from './schedule';
import type { Context } from './settings';

const LOOK_AGAIN_MS = 500;
/** How long the same mark must stay before another server takes the refresh over. */
const GIVEN_UP_MS = 40_000;
/** A mark that took longer to write is written again, so that 10 seconds are left to save. */
const LONGEST_MARKING_MS = 10_000;
const MARK_BYTES = 16;

const NEVER = new AbortController().signal;

const isActive = (saved: Saved | undefined): saved is Saved =>
  saved?.data.status === 'active';

/** What a server has seen of a row that another server has marked. */
interface Seen {
  readonly version: number;
  readonly since: number;
}

/** Tells by the clock of this server alone whether the one that marked the row has stopped. */
function look(seen: Seen | undefined, { row }: Saved, now: number): Seen {
  return seen?.version === row.version
    ? seen
    : { version: row.version, since: now };
}

/** Marks the row as refreshed by this server. Undefined when somebody else was faster, or it took too long. */
async function markRow(
  context: Context,
  saved: Saved,
  mark: string,
): Promise<Saved | undefined> {
  const { clock } = context;
  const start = clock.now();
  const { dueAt } = saved.row;
  const marked = await write(context, saved, {
    data: { ...saved.data, mark },
    dueAt,
  });
  return clock.now() - start <= LONGEST_MARKING_MS ? marked : undefined;
}

/** Waits until no other server refreshes the sign-in, and marks it. Undefined when it is gone or has ended. */
async function takeTurn(
  context: Context,
  id: string,
  mark: string,
): Promise<Saved | undefined> {
  const { clock } = context;
  let seen: Seen | undefined;
  let saved = await readSignIn(context, id);
  while (isActive(saved)) {
    seen = look(seen, saved, clock.now());
    const isMine = saved.data.mark === undefined || saved.data.mark === mark;
    if (isMine || clock.now() - seen.since >= GIVEN_UP_MS) {
      const marked = await markRow(context, saved, mark);
      if (marked !== undefined) {
        return marked;
      }
    } else {
      await clock.sleep(LOOK_AGAIN_MS, NEVER);
    }
    saved = await readSignIn(context, id);
  }
  return undefined;
}

function afterRefresh(
  { data }: Saved,
  text: SavedCredentials,
  now: number,
): Next {
  const { mark: _mark, ...rest } = data;
  return {
    data: { ...rest, credentials: text },
    // The same text means that nothing was refreshed. refreshDue finds out why.
    dueAt:
      text === data.credentials
        ? toInstant(now)
        : dueAfterRefresh(data.credentials, text, now),
  };
}

/** Saves the text and takes the mark away. False when another server has saved other credentials. */
async function keep(
  context: Context,
  marked: Saved,
  text: SavedCredentials,
): Promise<boolean> {
  const { credentials } = marked.data;
  let saved: Saved | undefined = marked;
  while (isActive(saved) && saved.data.credentials === credentials) {
    const next = afterRefresh(saved, text, context.clock.now());
    if ((await write(context, saved, next)) !== undefined) {
      return true;
    }
    saved = await readSignIn(context, marked.row.id);
  }
  return false;
}

/** Saves the credentials of one sign-in for core, so that two servers never refresh them at once. */
export function updaterOf(context: Context, id: string): UpdateCredentials {
  return async refresh => {
    const mark = randomBytes(MARK_BYTES).toString('base64url');
    let marked = await takeTurn(context, id, mark);
    while (marked !== undefined) {
      const text = await refresh(marked.data.credentials);
      if (await keep(context, marked, text)) {
        return text;
      }
      marked = await takeTurn(context, id, mark);
    }
    return undefined;
  };
}
