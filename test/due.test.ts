import { describe, expect, it } from 'vitest';
import { memoryStore } from '../src/testkit/memory-store';
import { begin, comeBack, DAY, HOUR, mockHost, rowOf, signIn } from './mock';

const ownerId = 'owner-1';

/** How many days from now the row is due. */
const daysOf = (dueAt: string | undefined, now: number) =>
  dueAt === undefined ? undefined : (Date.parse(dueAt) - now) / DAY;

const failsToGive = () => {
  throw new Error('A mock of a database that is down.');
};

describe('refreshDue', () => {
  it('refreshes halfway to the end, and not before', async () => {
    const { serve, clock, vendor, store } = mockHost();
    const auth = serve();
    const signInId = await signIn(auth);
    await clock.advance(49 * DAY);
    await clock.run(auth.refreshDue());
    expect(vendor.refreshes).toBe(0);
    await clock.advance(DAY);
    await clock.run(auth.refreshDue());
    expect(vendor.refreshes).toBe(1);
    const { dueAt } = await rowOf(store, signInId);
    expect(daysOf(dueAt, clock.now())).toBeCloseTo(50);
  });

  it('refreshes more sign-ins than it takes at once, each once', async () => {
    const store = memoryStore();
    const { serve, clock, vendor } = mockHost({ store });
    const auth = serve();
    for (let index = 0; index < 25; index += 1) {
      await signIn(auth);
    }
    vendor.isDown = true;
    await clock.advance(51 * DAY);
    await clock.run(auth.refreshDue());
    expect(vendor.refreshes).toBe(25);
  });

  it('is never due when the accounting system names no end', async () => {
    const { serve, vendor, store } = mockHost();
    vendor.lives = undefined;
    const signInId = await signIn(serve());
    expect(await rowOf(store, signInId)).not.toHaveProperty('dueAt');
  });

  it('waits for the end when a refresh does not move it, and ends then', async () => {
    const { serve, clock, vendor, store, ended } = mockHost();
    const auth = serve();
    vendor.movesEnd = false;
    const signInId = await signIn(auth);
    await clock.advance(50 * DAY);
    await clock.run(auth.refreshDue());
    const { dueAt } = await rowOf(store, signInId);
    expect(dueAt).toBe('2026-04-11T00:00:00.000Z');
    await clock.advance(50 * DAY);
    vendor.valid = 'over';
    await clock.run(auth.refreshDue());
    expect(ended).toEqual([{ ownerId, signInId }]);
  });

  it('looks again halfway to the end when there is nothing to refresh yet', async () => {
    const { serve, clock, vendor, store } = mockHost();
    const auth = serve();
    vendor.accessLives = 80 * DAY;
    const signInId = await signIn(auth);
    await clock.advance(50 * DAY);
    await clock.run(auth.refreshDue());
    expect(vendor.refreshes).toBe(0);
    const { dueAt } = await rowOf(store, signInId);
    expect(daysOf(dueAt, clock.now())).toBeCloseTo(25);
  });

  it('tries again an hour later when the accounting system is down', async () => {
    const { serve, clock, vendor, store, ended, logger } = mockHost();
    const auth = serve();
    const signInId = await signIn(auth);
    vendor.isDown = true;
    await clock.advance(50 * DAY);
    await clock.run(auth.refreshDue());
    const { dueAt } = await rowOf(store, signInId);
    expect(daysOf(dueAt, clock.now())).toBeCloseTo(HOUR / DAY);
    expect(ended).toEqual([]);
    expect(logger.entries).toContainEqual({
      level: 'warn',
      event: 'sign_in_not_refreshed',
      fields: { signInId, code: 'unavailable' },
    });
  });

  it('tells the host, and then marks the sign-in as ended', async () => {
    const { serve, clock, vendor, store, ended } = mockHost();
    const auth = serve();
    const signInId = await signIn(auth);
    vendor.valid = 'revoked by the user';
    await clock.advance(50 * DAY);
    await clock.run(auth.refreshDue());
    expect(ended).toEqual([{ ownerId, signInId }]);
    expect(await rowOf(store, signInId)).not.toHaveProperty('dueAt');
    await clock.run(auth.refreshDue());
    expect(ended).toHaveLength(1);
  });

  it('tells the host again when it could not be told', async () => {
    const { serve, clock, vendor, ended, logger } = mockHost();
    const auth = serve();
    const signInId = await signIn(auth);
    vendor.valid = 'revoked by the user';
    await clock.advance(50 * DAY);
    const fails = serve({
      onSignInEnded: () => {
        throw new Error('A mock of a mail server that is down.');
      },
    });
    await clock.run(fails.refreshDue());
    expect(logger.entries.at(-1)).toMatchObject({
      event: 'on_sign_in_ended_failed',
    });
    expect(await auth.signIns(ownerId)).toMatchObject([{ status: 'active' }]);
    await clock.run(auth.refreshDue());
    expect(ended).toEqual([{ ownerId, signInId }]);
  });

  it('ends no sign-in that the user has renewed meanwhile', async () => {
    const { serve, clock, vendor, store } = mockHost();
    const auth = serve();
    const signInId = await signIn(auth);
    vendor.valid = 'revoked by the user';
    await clock.advance(50 * DAY);
    const renews = serve({
      onSignInEnded: async () => {
        await signIn(auth, { signInId });
      },
    });
    await clock.run(renews.refreshDue());
    expect(await auth.signIns(ownerId)).toMatchObject([{ status: 'active' }]);
    const { dueAt } = await rowOf(store, signInId);
    expect(daysOf(dueAt, clock.now())).toBeCloseTo(50);
  });

  it('goes on with the others when one cannot be read', async () => {
    const { serve, clock, vendor, store, logger } = mockHost();
    const auth = serve();
    const [first, second] = [await signIn(auth), await signIn(auth)];
    vendor.isDown = true;
    await store.replace(
      { ...(await rowOf(store, first)), version: 2, data: 'broken' },
      1,
    );
    await clock.advance(50 * DAY);
    await clock.run(auth.refreshDue());
    expect(vendor.refreshes).toBe(1);
    expect(logger.entries).toContainEqual(
      expect.objectContaining({ event: 'sign_in_not_readable' }),
    );
    const { dueAt } = await rowOf(store, second);
    expect(daysOf(dueAt, clock.now())).toBeCloseTo(HOUR / DAY);
  });

  it('tries again an hour later when the host cannot give the options', async () => {
    const { serve, clock, connector, store, logger } = mockHost();
    const signInId = await signIn(serve());
    await clock.advance(50 * DAY);
    const fails = serve({
      connectors: {
        books: { connector, options: failsToGive },
      },
    });
    await clock.run(fails.refreshDue());
    expect(logger.entries).toContainEqual(
      expect.objectContaining({ event: 'sign_in_refresh_failed' }),
    );
    const { dueAt } = await rowOf(store, signInId);
    expect(daysOf(dueAt, clock.now())).toBeCloseTo(HOUR / DAY);
  });

  it('leaves a sign-in alone for an hour when its connector was taken away', async () => {
    const { serve, clock, connector, store } = mockHost();
    const signInId = await signIn(serve());
    await clock.advance(50 * DAY);
    const other = serve({ connectors: { other: { connector, options: {} } } });
    await clock.run(other.refreshDue());
    const { dueAt } = await rowOf(store, signInId);
    expect(daysOf(dueAt, clock.now())).toBeCloseTo(HOUR / DAY);
  });

  it('removes the sign-ins that nobody finished', async () => {
    const { serve, clock, logger } = mockHost();
    const auth = serve();
    const started = await begin(auth);
    await clock.advance(HOUR + 1);
    await clock.run(auth.refreshDue());
    const { back } = await comeBack(auth, started);
    expect(back['error']).toBe('validation_failed');
    expect(logger.entries).toEqual([]);
  });
});
