import { describe, expect, it } from 'vitest';
import type { Store } from '../src/index';
import { memoryStore, runStoreSuite, runTransportSuite } from '../src/testkit';
import { mountWith } from './transport';
import type { Faults } from './transport';

const pathsOf = (issues: readonly { readonly path: string }[]) => [
  ...new Set(issues.map(({ path }) => path)),
];

type Break = (store: Store) => Partial<Store>;

const inMemory = async () => await Promise.resolve(memoryStore());

describe('runStoreSuite', () => {
  it('finds nothing wrong with the store in memory', async () => {
    expect(await runStoreSuite({ open: inMemory })).toEqual([]);
  });

  it.each<readonly [string, string, Break]>([
    [
      'reads a pending row and leaves it there',
      'takePending gives a row to one caller only',
      store => ({
        takePending: async id => {
          const row = await store.takePending(id);
          if (row !== undefined) {
            await store.addPending(row);
          }
          return row;
        },
      }),
    ],
    [
      'forgets no pending row',
      'removeExpired removes what expired before the time',
      () => ({
        removeExpired: async () => {
          await Promise.resolve();
        },
      }),
    ],
    [
      'counts versions by itself',
      'add and get keep a row as it is',
      store => ({
        add: async row => {
          await store.add({ ...row, version: 1 });
        },
      }),
    ],
    [
      'takes owners that differ in case for one',
      'ids and owners are compared byte for byte',
      store => ({
        list: async owner => [
          ...(await store.list(owner)),
          ...(owner === 'A' ? await store.list('a') : []),
        ],
      }),
    ],
    [
      'gives what is due in no order',
      'listDue gives what is due, the earliest first',
      store => ({
        listDue: async (now, limit) =>
          (await store.listDue(now, limit)).toReversed(),
      }),
    ],
    [
      'reads the version and writes later',
      'replace lets one writer win',
      store => ({
        replace: async (next, version) => {
          const isSame = (await store.get(next.id))?.version === version;
          if (isSame) {
            await store.remove(next.id);
            await store.add(next);
          }
          return isSame;
        },
      }),
    ],
    [
      'rejects when there is nothing to remove',
      'remove removes one row, and none is no error',
      store => ({
        remove: async id => {
          if ((await store.get(id)) === undefined) {
            throw new Error('Not there.');
          }
          await store.remove(id);
        },
      }),
    ],
  ])('finds a store that %s', async (_name, path, breakIt) => {
    const open = async () => {
      const store = memoryStore();
      return await Promise.resolve({ ...store, ...breakIt(store) });
    };
    expect(pathsOf(await runStoreSuite({ open }))).toEqual([path]);
  });
});

describe('runTransportSuite', () => {
  it('finds nothing wrong with a transport that keeps every rule', async () => {
    expect(await runTransportSuite({ mount: mountWith() })).toEqual([]);
  });

  it.each<readonly [Faults, string]>([
    [
      { trustsHost: true },
      'the address is baseUrl, the path below it, and the query',
    ],
    [{ rebuildsBody: true }, 'a body that was read before is never rebuilt'],
    [{ findsOwnerFirst: true }, 'ownerOf is called only when it is asked for'],
    [
      { mergesCookies: true },
      'the status, each header and the bytes of the body are sent',
    ],
    [
      { sendsText: true },
      'the status, each header and the bytes of the body are sent',
    ],
    [{ hidesErrors: true }, 'an error goes to the framework'],
  ])('finds the fault %o', async (faults, path) => {
    const issues = await runTransportSuite({ mount: mountWith(faults) });
    expect(pathsOf(issues)).toContain(path);
  });
});
