// The two interfaces of this package: what a transport is given, and what a storage gives.

import type { Instant } from '@billfold/server';

/** Says who is signed in to the host. `undefined` when nobody is. */
export type FindOwner = () => Promise<string | undefined>;

/** What a transport is given: the routes of a sign-in, on the classes of the web standard. */
export interface Handler {
  /** Where the routes are, as a browser sees them. It has no slash at its end. */
  readonly baseUrl: string;
  /**
   * Answers one request. Its address is `baseUrl`, the path below it, and the query as it was
   * sent. An error means a fault of the host, such as a database that is down.
   */
  handle(request: Request, ownerId: FindOwner): Promise<Response>;
}

/** A sign-in that has started, until the user is back. */
export interface StoredPending {
  readonly id: string;
  readonly expiresAt: Instant;
  readonly data: string;
}

/** A saved sign-in. */
export interface StoredSignIn {
  readonly id: string;
  /** 1 to 255 characters. */
  readonly ownerId: string;
  /** A whole number, one higher with each write. */
  readonly version: number;
  /** When `refreshDue` looks at it. Never, when it is left out. */
  readonly dueAt?: Instant;
  /** Up to 1 MiB of plain ASCII text, which a store never reads. */
  readonly data: string;
}

/**
 * What a storage gives. Each method rejects when the database fails, and never gives
 * `undefined`, `false` or an empty list for a failure. It reads what was last written, and
 * compares ids and owner ids byte for byte. Each time is in UTC with three digits for the
 * milliseconds, so times sort as text.
 */
export interface Store {
  addPending(pending: StoredPending): Promise<void>;
  /** Gives it and removes it, in one step: of two calls at once, one gets it. */
  takePending(id: string): Promise<StoredPending | undefined>;
  /** Removes the pending ones whose `expiresAt` is before `now`. */
  removeExpired(now: Instant): Promise<void>;

  add(signIn: StoredSignIn): Promise<void>;
  get(id: string): Promise<StoredSignIn | undefined>;
  list(ownerId: string): Promise<readonly StoredSignIn[]>;
  /** Those whose `dueAt` is `now` or before, the earliest first. */
  listDue(now: Instant, limit: number): Promise<readonly StoredSignIn[]>;
  /**
   * Writes `next` in place of the row with its id, only if that row still has this version. It
   * is one step: of two calls at once with the same version, one gives `true`.
   */
  replace(next: StoredSignIn, version: number): Promise<boolean>;
  /** Removing what is not there is no error. */
  remove(id: string): Promise<void>;
}
