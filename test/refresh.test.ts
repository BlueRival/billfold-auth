import { describe, expect, it } from 'vitest';
import type { Auth, Store } from '../src/index';
import { memoryStore } from '../src/testkit/memory-store';
import { HOUR, mockHost, rowOf, signIn } from './mock';

const ownerId = 'owner-1';

const open = async (auth: Auth, signInId: string) => {
  const companyId = 'company-1';
  const books = await auth.connect({ ownerId, signInId, companyId });
  return books.ok ? 'ok' : books.error.code;
};

const times = <T>(count: number, make: () => T): readonly T[] =>
  Array.from({ length: count }, make);

/** A store that a test makes stop or fail, for one of the servers. */
function mockStore(inner: Store) {
  const state = { replaced: 0 };
  return {
    state,
    with: (replace: Store['replace']): Store => ({
      ...inner,
      replace: async (next, version) => {
        state.replaced += 1;
        return await replace(next, version);
      },
    }),
  };
}

const forever = async () =>
  await new Promise<never>(() => {
    // A server that has stopped.
  });

describe('two servers that need the same sign-in', () => {
  it('ask the accounting system once, whichever of them is first', async () => {
    const { serve, clock, vendor } = mockHost();
    const signInId = await signIn(serve());
    await clock.advance(2 * HOUR);
    const calls = times(8, serve).map(async auth => await open(auth, signInId));
    expect(await clock.run(Promise.all(calls))).toEqual(times(8, () => 'ok'));
    expect([vendor.refreshes, vendor.overlaps]).toEqual([1, 0]);
  });

  it('go on when one of them stops before it asks', async () => {
    const store = memoryStore();
    const { serve, clock, vendor } = mockHost({ store });
    const signInId = await signIn(serve());
    await clock.advance(2 * HOUR);
    const stops = mockStore(store).with(async (next, version) => {
      await store.replace(next, version);
      return await forever();
    });
    const stopped = open(serve({ store: stops }), signInId);
    const start = clock.now();
    expect(await clock.run(open(serve(), signInId))).toBe('ok');
    expect(clock.now() - start).toBeLessThan(60_000);
    expect([vendor.refreshes, vendor.overlaps]).toEqual([1, 0]);
    void stopped;
  });

  it('do not both save when one was frozen and goes on', async () => {
    const store = memoryStore();
    const { serve, clock, vendor } = mockHost({ store });
    const signInId = await signIn(serve());
    await clock.advance(2 * HOUR);
    const mock = mockStore(store);
    // Its mark is written, and it hears of it 50 seconds later.
    const slow = mock.with(async (next, version) => {
      const isDone = await store.replace(next, version);
      if (mock.state.replaced === 1) {
        await clock.sleep(50_000, new AbortController().signal);
      }
      return isDone;
    });
    const calls = [
      open(serve({ store: slow }), signInId),
      open(serve(), signInId),
    ];
    expect(await clock.run(Promise.all(calls))).toEqual(['ok', 'ok']);
    expect([vendor.refreshes, vendor.overlaps]).toEqual([1, 0]);
  });
});

describe('one server', () => {
  it('saves again what the database did not take the first time', async () => {
    const store = memoryStore();
    const { serve, clock, vendor } = mockHost({ store });
    const signInId = await signIn(serve());
    await clock.advance(2 * HOUR);
    const mock = mockStore(store);
    const refuses = mock.with(async (next, version) => {
      const isSave = mock.state.replaced === 2;
      return isSave ? false : await store.replace(next, version);
    });
    expect(await clock.run(open(serve({ store: refuses }), signInId))).toBe(
      'ok',
    );
    expect([vendor.refreshes, mock.state.replaced]).toEqual([1, 3]);
  });

  it('refreshes again when the user has signed in again meanwhile', async () => {
    const store = memoryStore();
    const { serve, clock, vendor } = mockHost({ store });
    const auth = serve();
    const signInId = await signIn(auth);
    await clock.advance(2 * HOUR);
    const mock = mockStore(store);
    const late = mock.with(async (next, version) => {
      if (mock.state.replaced === 2) {
        await signIn(auth, { signInId });
      }
      return await store.replace(next, version);
    });
    expect(await clock.run(open(serve({ store: late }), signInId))).toBe('ok');
    expect(await clock.run(open(auth, signInId))).toBe('ok');
    expect(vendor.valid).toMatch(/^refresh-[34]$/u);
  });

  it('gives auth_required when the sign-in is removed before the refresh', async () => {
    const store = memoryStore();
    const { serve, clock, vendor } = mockHost({ store });
    const signInId = await signIn(serve());
    await clock.advance(2 * HOUR);
    const gone = mockStore(store).with(async () => {
      await store.remove(signInId);
      return false;
    });
    const code = await clock.run(open(serve({ store: gone }), signInId));
    expect([code, vendor.refreshes]).toEqual(['auth_required', 0]);
  });

  it('is due at once when the accounting system gave nothing new', async () => {
    const { serve, clock, vendor, store } = mockHost();
    const auth = serve();
    const signInId = await signIn(auth);
    await clock.advance(2 * HOUR);
    vendor.isDown = true;
    expect(await clock.run(open(auth, signInId))).toBe('unavailable');
    const { dueAt = '' } = await rowOf(store, signInId);
    expect(Date.parse(dueAt)).toBeLessThanOrEqual(clock.now());
  });
});
