import { createError, err } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import {
  BASE_URL,
  begin,
  comeBack,
  HOUR,
  is,
  mockHost,
  rowOf,
  signIn,
} from './mock';

const post = (path: string, headers: Readonly<Record<string, string>> = {}) =>
  new Request(`${BASE_URL}${path}`, { method: 'POST', headers });

describe('the route that starts a sign-in', () => {
  it('sends the user to the accounting system, with a cookie for this browser', async () => {
    const { serve, store } = mockHost();
    const { answer, url, state } = await begin(serve());
    expect(answer.status).toBe(303);
    expect(url.origin).toBe('https://books.example');
    expect(url.searchParams.get('redirectUri')).toBe(`${BASE_URL}/callback`);
    expect(answer.headers.get('set-cookie')).toMatch(
      /^billfold-[0-9a-f]{16}=[\w-]{43}; Path=\/billfold; Max-Age=3600; HttpOnly; SameSite=Lax; Secure$/u,
    );
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer');
    expect(state).toMatch(/^[\w-]{43}$/u);
    // The store never gets the state itself.
    expect(await store.takePending(state)).toBeUndefined();
  });

  it('gives the address as JSON to a page that asks for it', async () => {
    const accept = { accept: 'application/json' };
    const request = post('/sign-in/books?access=read', accept);
    const answer = await mockHost().serve().handle(request, is('owner-1'));
    expect(answer.status).toBe(200);
    expect(answer.headers.has('set-cookie')).toBe(true);
    expect(await answer.text()).toMatch(
      /^\{"url":"https:\/\/books\.example\/sign-in\?/u,
    );
  });

  it('sets a cookie that a browser keeps without https, for development', async () => {
    const auth = mockHost({ baseUrl: 'http://localhost:3000' }).serve();
    const url = `${auth.baseUrl}/sign-in/books?access=read`;
    const request = new Request(url, { method: 'POST' });
    const { headers } = await auth.handle(request, is('owner-1'));
    expect(headers.get('set-cookie')).toMatch(/; Path=\/; .*SameSite=Lax$/u);
  });

  it.each([
    [401, 'auth_required', '/sign-in/books?access=read', undefined],
    [400, 'validation_failed', '/sign-in/books', 'owner-1'],
    [400, 'validation_failed', '/sign-in/books?access=all', 'owner-1'],
    [404, 'not_found', '/sign-in/other?access=read', 'owner-1'],
    [404, 'not_found', '/sign-in/constructor?access=read', 'owner-1'],
    [404, 'not_found', '/sign-in/%00?access=read', 'owner-1'],
    [404, 'not_found', '/sign-in/books?access=read&signInId=%00', 'owner-1'],
    [404, 'not_found', '/webhooks/books', 'owner-1'],
    [404, 'not_found', '/', 'owner-1'],
    [405, 'unsupported', '/callback', 'owner-1'],
  ])('answers %i %s to %s', async (status, error, path, ownerId) => {
    const answer = await mockHost().serve().handle(post(path), is(ownerId));
    expect(answer.status).toBe(status);
    expect(await answer.json()).toEqual({ error });
    expect(answer.headers.get('cache-control')).toBe('no-store');
  });

  it('refuses a page of another site, a link, and a path next to its own', async () => {
    const auth = mockHost().serve();
    const path = '/sign-in/books?access=read';
    const foreign = post(path, { 'sec-fetch-site': 'cross-site' });
    expect((await auth.handle(foreign, is('owner-1'))).status).toBe(403);
    const link = await auth.handle(
      new Request(`${BASE_URL}${path}`),
      is('owner-1'),
    );
    expect(link.status).toBe(405);
    expect(link.headers.get('allow')).toBe('POST');
    const next = new Request(`${BASE_URL}s/callback`);
    expect((await auth.handle(next, is())).status).toBe(404);
  });

  it('renews no sign-in of another owner', async () => {
    const auth = mockHost().serve();
    const signInId = await signIn(auth);
    const request = post(`/sign-in/books?access=read&signInId=${signInId}`);
    expect((await auth.handle(request, is('owner-2'))).status).toBe(404);
  });

  it('answers 500, and logs why, when the options are wrong', async () => {
    const { serve, connector, logger } = mockHost();
    const auth = serve({
      connectors: {
        books: {
          options: {},
          connector: {
            ...connector,
            configure: () => err(createError('config_invalid')),
          },
        },
      },
    });
    const request = post('/sign-in/books?access=read');
    expect((await auth.handle(request, is('owner-1'))).status).toBe(500);
    expect(logger.entries.at(-1)).toMatchObject({
      event: 'sign_in_not_started',
      fields: { connector: 'books', code: 'config_invalid' },
    });
  });

  it.each(['', 'x'.repeat(256)])(
    'throws for an owner id that a store cannot hold',
    async ownerId => {
      const request = post('/sign-in/books?access=read');
      const answer = mockHost().serve().handle(request, is(ownerId));
      await expect(answer).rejects.toThrow(/1 to 255 characters/u);
    },
  );
});

describe('the callback', () => {
  it('saves the sign-in, and sends the user to the page of the host', async () => {
    const { serve, store } = mockHost();
    const auth = serve();
    const { answer, back } = await comeBack(auth, await begin(auth));
    expect(answer.status).toBe(303);
    expect(Object.keys(back)).toEqual(['tab', 'signInId']);
    expect(answer.headers.get('set-cookie')).toMatch(/=; .*Max-Age=0/u);
    const row = await rowOf(store, back['signInId'] ?? '');
    expect(row).toMatchObject({ ownerId: 'owner-1', version: 1 });
    expect(row.data).not.toContain('refresh-1');
    // Halfway to the end of a refresh token of 100 days.
    expect(row.dueAt).toBe('2026-02-20T00:00:00.000Z');
  });

  it('keeps the id of a sign-in that is renewed', async () => {
    const { serve } = mockHost();
    const auth = serve();
    const signInId = await signIn(auth);
    expect(await signIn(auth, { signInId, access: 'read' })).toBe(signInId);
    expect(await auth.signIns('owner-1')).toMatchObject([
      { signInId, access: 'read', status: 'active' },
    ]);
  });

  it('says not_found when the sign-in to renew was ended meanwhile', async () => {
    const auth = mockHost().serve();
    const signInId = await signIn(auth);
    const started = await begin(auth, { signInId });
    await auth.endSignIn({ ownerId: 'owner-1', signInId });
    const { back } = await comeBack(auth, started);
    expect(back['error']).toBe('not_found');
    expect(await auth.signIns('owner-1')).toEqual([]);
  });

  it('works once', async () => {
    const auth = mockHost().serve();
    const started = await begin(auth);
    await comeBack(auth, started);
    const { back } = await comeBack(auth, started);
    expect(back).toEqual({ tab: 'books', error: 'validation_failed' });
  });

  it.each([
    ['another browser', { cookie: '' }, 'permission_denied'],
    ['another owner', { ownerId: 'owner-2' }, 'permission_denied'],
    ['a state of nobody', { state: 'guess' }, 'validation_failed'],
    ['a user who said no', { code: 'no' }, 'permission_denied'],
  ])('refuses %s', async (_name, change, error) => {
    const auth = mockHost().serve();
    const { state, cookie } = await begin(auth);
    const { back } = await comeBack(auth, { state, cookie, ...change });
    expect(back['error']).toBe(error);
    expect(await auth.signIns('owner-1')).toEqual([]);
  });

  it('refuses a cookie of the right name with another value', async () => {
    const auth = mockHost().serve();
    const { state, cookie } = await begin(auth);
    const wrong = cookie.replace(/=.*/u, '=guess');
    const { back } = await comeBack(auth, { state, cookie: wrong });
    expect(back['error']).toBe('permission_denied');
  });

  it('finds its cookie among others, and takes the same owner', async () => {
    const auth = mockHost().serve();
    const started = await begin(auth);
    const cookie = `session=1; ${started.cookie}; other=2`;
    const ownerId = 'owner-1';
    const { back } = await comeBack(auth, { ...started, cookie, ownerId });
    expect(back).not.toHaveProperty('error');
  });

  it('refuses a user who comes back after an hour', async () => {
    const { serve, clock } = mockHost();
    const started = await begin(serve());
    await clock.advance(HOUR);
    const { back } = await comeBack(serve(), started);
    expect(back['error']).toBe('validation_failed');
  });

  it('says not_found when the connector was taken away meanwhile', async () => {
    const { serve, connector } = mockHost();
    const started = await begin(serve());
    const other = serve({ connectors: { other: { connector, options: {} } } });
    expect((await comeBack(other, started)).back['error']).toBe('not_found');
  });
});
