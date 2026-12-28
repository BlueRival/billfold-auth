// A mock of an accounting system, and of a host that uses the package.

import type { Access, Connector } from '@billfold/server';
import { Instant, TenantId } from '@billfold/server';
import {
  AdapterId,
  capabilitiesOf,
  ConnectorId,
  createError,
  err,
  ok,
} from '@billfold/server/connector';
import type { Adapter, Credentials } from '@billfold/server/connector';
import { FakeClock, mockLogger } from '@billfold/server/testkit';
import { createAuth } from '../src/index';
import type { Auth, AuthSettings, SignInRef, Store } from '../src/index';
import { memoryStore } from '../src/testkit/memory-store';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

const unused = async () => await Promise.resolve(err(createError('internal')));

const ADAPTER: Adapter = {
  id: AdapterId.parse('v1'),
  capabilities: {
    contactRoles: 'combined',
    currencies: 'any',
    objects: {},
    reports: {},
  },
  limits: [],
  classify: () => ({ kind: 'ok' }),
  company: { get: unused },
  objects: {},
};

/** What a test changes while it runs. */
export interface Vendor {
  /** The refresh token that works. Each works once. */
  valid: string;
  /** How often a refresh was asked for, and how often two were asked for at once. */
  refreshes: number;
  overlaps: number;
  isDown: boolean;
  /** How long a refresh token lives. Undefined: the vendor names no end. */
  lives: number | undefined;
  /** How long an access token lives. */
  accessLives: number;
  /** False: a refresh does not move the end. */
  movesEnd: boolean;
  readonly revoked: string[];
  readonly options: string[];
}

const END = Instant.parse('2026-04-11T00:00:00.000Z');

const at = (ms: number) => Instant.parse(new Date(ms).toISOString());

export function mockVendor(clock: FakeClock) {
  const vendor: Vendor = {
    valid: 'none',
    refreshes: 0,
    overlaps: 0,
    isDown: false,
    lives: 100 * DAY,
    accessLives: HOUR,
    movesEnd: true,
    revoked: [],
    options: [],
  };
  let given = 0;
  let running = 0;
  const issue = (): Credentials => {
    given += 1;
    vendor.valid = `refresh-${String(given)}`;
    const { lives, movesEnd } = vendor;
    const end = movesEnd && lives !== undefined ? at(clock.now() + lives) : END;
    return {
      accessToken: `access-${String(given)}`,
      accessTokenExpiresAt: at(clock.now() + vendor.accessLives),
      refreshToken: vendor.valid,
      ...(lives === undefined ? {} : { refreshTokenExpiresAt: end }),
      attributes: {},
    };
  };
  const refresh = async ({ refreshToken }: Credentials) => {
    vendor.refreshes += 1;
    vendor.overlaps += running;
    running += 1;
    await clock.sleep(1000, new AbortController().signal);
    running -= 1;
    if (vendor.isDown) {
      return err(createError('unavailable'));
    }
    return refreshToken === vendor.valid
      ? ok(issue())
      : err(createError('auth_required'));
  };
  const connector: Connector = {
    manifest: {
      id: ConnectorId.parse('mock'),
      name: 'Mock Books',
      pkce: true,
    },
    configFields: [],
    configure: options => {
      vendor.options.push(options['clientId'] ?? '');
      return ok({
        auth: {
          classify: () => ({ kind: 'ok' }),
          signInUrl: ({ redirectUri, state, access }) => {
            const query = new URLSearchParams({ redirectUri, state, access });
            return `https://books.example/sign-in?${query.toString()}`;
          },
          exchange: async (_ctx, { callbackParams }) =>
            await Promise.resolve(
              callbackParams['code'] === 'good'
                ? ok({
                    credentials: issue(),
                    tenants: [
                      {
                        tenantId: TenantId.parse('company-1'),
                        name: 'Acme',
                        attributes: {},
                      },
                    ],
                  })
                : err(createError('permission_denied')),
            ),
          refresh: async (_ctx, credentials) => await refresh(credentials),
          revoke: async (_ctx, { refreshToken = '' }) => {
            vendor.revoked.push(refreshToken);
            return await Promise.resolve(
              vendor.isDown ? err(createError('unavailable')) : ok(undefined),
            );
          },
        },
        adapters: [ADAPTER],
        inspect: async () =>
          await Promise.resolve(
            ok({
              adapterId: ADAPTER.id,
              capabilities: capabilitiesOf(ADAPTER),
            }),
          ),
      });
    },
  };
  return { vendor, connector };
}

export const KEY = {
  id: 'one',
  key: Buffer.alloc(32, 1).toString('base64'),
} as const;

/** The host's address, with the path that the package is mounted at. */
export const BASE_URL = 'https://app.example.com/billfold';

/** A host with everything it needs. `serve` gives one more server on the same store. */
export function mockHost(change: Partial<AuthSettings> = {}) {
  const clock = new FakeClock();
  const logger = mockLogger();
  const { vendor, connector } = mockVendor(clock);
  const store = change.store ?? memoryStore();
  const ended: SignInRef[] = [];
  const serve = (other: Partial<AuthSettings> = {}) =>
    createAuth({
      baseUrl: BASE_URL,
      returnUrl: 'https://app.example.com/settings?tab=books',
      connectors: { books: { connector, options: { clientId: 'client-1' } } },
      keys: [KEY],
      clock,
      logger,
      onSignInEnded: ref => {
        ended.push(ref);
      },
      ...change,
      ...other,
      store: other.store ?? store,
    });
  return { clock, logger, vendor, connector, store, ended, serve };
}

export const is = (ownerId?: string) => async () =>
  await Promise.resolve(ownerId);

export interface Start {
  readonly ownerId?: string;
  readonly access?: Access;
  readonly signInId?: string;
}

/** Starts a sign-in as a browser does, and gives what the browser holds then. */
export async function begin(
  auth: Auth,
  { ownerId = 'owner-1', access = 'read_write', signInId }: Start = {},
) {
  const query = new URLSearchParams({
    access,
    ...(signInId === undefined ? {} : { signInId }),
  });
  const request = new Request(`${BASE_URL}/sign-in/books?${query.toString()}`, {
    method: 'POST',
  });
  const answer = await auth.handle(request, is(ownerId));
  const url = new URL(answer.headers.get('location') ?? '');
  const state = url.searchParams.get('state') ?? '';
  const [cookie = ''] = (answer.headers.get('set-cookie') ?? '').split(';');
  return { answer, url, state, cookie };
}

export interface Back {
  readonly state: string;
  readonly cookie: string;
  readonly code?: string;
  readonly ownerId?: string;
}

/** Comes back from the accounting system. Gives the query that the host's page gets. */
export async function comeBack(
  auth: Auth,
  { state, cookie, code = 'good', ownerId }: Back,
) {
  const query = new URLSearchParams({ state, code });
  const request = new Request(`${BASE_URL}/callback?${query.toString()}`, {
    headers: { cookie },
  });
  const answer = await auth.handle(request, is(ownerId));
  const url = new URL(answer.headers.get('location') ?? '');
  return { answer, back: Object.fromEntries(url.searchParams) };
}

/** Signs an owner in, and gives the id of the sign-in. */
export async function signIn(auth: Auth, start: Start = {}) {
  const { back } = await comeBack(auth, await begin(auth, start));
  return back['signInId'] ?? '';
}

/** What the store holds of a sign-in. */
export async function rowOf(store: Store, signInId: string) {
  const row = await store.get(signInId);
  if (row === undefined) {
    throw new Error('The store has no such sign-in.');
  }
  return row;
}
