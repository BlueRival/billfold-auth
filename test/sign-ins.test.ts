import { describe, expect, it } from 'vitest';
import type { Auth } from '../src/index';
import { DAY, HOUR, mockHost, rowOf, signIn } from './mock';

const ownerId = 'owner-1';
const companyId = 'company-1';

const optionsOf = async (owner: string) =>
  await Promise.resolve({ clientId: `client of ${owner}` });

const codeOf = async (auth: Auth, signInId: string, owner = ownerId) => {
  const books = await auth.connect({ ownerId: owner, signInId, companyId });
  return books.ok ? 'ok' : books.error.code;
};

describe('signIns', () => {
  it('lists the sign-ins of the owner, with their companies and their end', async () => {
    const auth = mockHost().serve();
    const signInId = await signIn(auth);
    await signIn(auth, { ownerId: 'owner-2' });
    expect(await auth.signIns(ownerId)).toEqual([
      {
        signInId,
        connector: 'books',
        access: 'read_write',
        companies: [{ companyId, name: 'Acme' }],
        status: 'active',
        endsAt: '2026-04-11T00:00:00.000Z',
      },
    ]);
  });
});

describe('connect', () => {
  it('opens the books of a company, and saves what it refreshes', async () => {
    const { serve, clock, vendor, store } = mockHost();
    const auth = serve();
    const signInId = await signIn(auth);
    const before = await rowOf(store, signInId);
    await clock.advance(2 * HOUR);
    expect(await clock.run(codeOf(auth, signInId))).toBe('ok');
    expect(await clock.run(codeOf(auth, signInId))).toBe('ok');
    expect(vendor.refreshes).toBe(1);
    const after = await rowOf(store, signInId);
    expect(after.version).toBeGreaterThan(before.version);
    expect(after.data).not.toBe(before.data);
  });

  it('gives not_found for another owner, and for an id that is none', async () => {
    const auth = mockHost().serve();
    const signInId = await signIn(auth);
    expect(await codeOf(auth, signInId, 'owner-2')).toBe('not_found');
    expect(await codeOf(auth, 'guess')).toBe('not_found');
    expect(await codeOf(auth, crypto.randomUUID())).toBe('not_found');
  });

  it('says so when the connector was taken away', async () => {
    const { serve, connector } = mockHost();
    const signInId = await signIn(serve());
    const other = serve({ connectors: { other: { connector, options: {} } } });
    const books = await other.connect({ ownerId, signInId, companyId });
    expect(books).toMatchObject({
      error: { code: 'config_invalid', issues: [{ path: 'connectors' }] },
    });
  });

  it('asks for the options of the owner', async () => {
    const { serve, connector, vendor } = mockHost();
    const auth = serve({
      connectors: {
        books: { connector, options: optionsOf },
      },
    });
    const signInId = await signIn(auth);
    await codeOf(auth, signInId);
    expect(new Set(vendor.options)).toEqual(new Set(['client of owner-1']));
  });

  it('gives auth_required for a sign-in that has ended', async () => {
    const { serve, clock, vendor } = mockHost();
    const auth = serve();
    const signInId = await signIn(auth);
    vendor.valid = 'revoked by the user';
    await clock.advance(51 * DAY);
    await clock.run(auth.refreshDue());
    expect(await codeOf(auth, signInId)).toBe('auth_required');
    expect(await auth.signIns(ownerId)).toMatchObject([{ status: 'ended' }]);
    // Signing in again brings it back.
    await signIn(auth, { signInId });
    expect(await codeOf(auth, signInId)).toBe('ok');
  });
});

describe('endSignIn', () => {
  it('ends the sign-in at the accounting system, and removes it', async () => {
    const { serve, vendor } = mockHost();
    const auth = serve();
    const signInId = await signIn(auth);
    expect(await auth.endSignIn({ ownerId, signInId })).toMatchObject({
      ok: true,
    });
    expect(vendor.revoked).toEqual(['refresh-1']);
    expect(await auth.signIns(ownerId)).toEqual([]);
  });

  it('removes it, and logs why, when the accounting system does not answer', async () => {
    const { serve, vendor, logger } = mockHost();
    const auth = serve();
    const signInId = await signIn(auth);
    vendor.isDown = true;
    await auth.endSignIn({ ownerId, signInId });
    expect(await auth.signIns(ownerId)).toEqual([]);
    expect(logger.entries).toContainEqual({
      level: 'warn',
      event: 'sign_in_not_revoked',
      fields: { signInId, code: 'unavailable' },
    });
  });

  it('gives not_found for another owner, and removes nothing', async () => {
    const auth = mockHost().serve();
    const signInId = await signIn(auth);
    const ended = await auth.endSignIn({ ownerId: 'owner-2', signInId });
    expect(ended).toMatchObject({ error: { code: 'not_found' } });
    expect(await auth.signIns(ownerId)).toHaveLength(1);
  });
});
