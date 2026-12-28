// When refreshDue looks at a sign-in again.

import { signInEndsAt } from '@billfold/server';
import type { Instant, SavedCredentials } from '@billfold/server';
import { toInstant } from './saved';

const HOUR_MS = 3_600_000;

const endOf = (credentials: SavedCredentials): number | undefined => {
  const end = signInEndsAt(credentials);
  return end === undefined ? undefined : Date.parse(end);
};

export const inAnHour = (now: number): Instant => toInstant(now + HOUR_MS);

/** Halfway to the end of a new sign-in. Never, when the accounting system names no end. */
export function firstDue(
  credentials: SavedCredentials,
  now: number,
): Instant | undefined {
  const end = endOf(credentials);
  return end === undefined ? undefined : toInstant(now + (end - now) / 2);
}

/** After a refresh. When it did not move the end, more of them will not help: it is due at the end. */
export function dueAfterRefresh(
  before: SavedCredentials,
  after: SavedCredentials,
  now: number,
): Instant | undefined {
  const old = endOf(before);
  const end = endOf(after);
  return end !== undefined && old !== undefined && end <= old
    ? toInstant(end)
    : firstDue(after, now);
}

/** After a look that found nothing to refresh: halfway to the end, and an hour on at least. */
export function dueAfterLook(
  credentials: SavedCredentials,
  now: number,
): Instant | undefined {
  const due = firstDue(credentials, now);
  const least = inAnHour(now);
  return due === undefined || due > least ? due : least;
}
