import type { Store, StoredPending, StoredSignIn } from '../contract';

interface Table<T> {
  readonly add: (row: T) => void;
  readonly get: (id: string) => T | undefined;
  readonly set: (row: T) => void;
  readonly remove: (id: string) => void;
  readonly all: () => readonly T[];
}

function createTable<T extends { readonly id: string }>(): Table<T> {
  const rows = new Map<string, T>();
  const set = (row: T): void => {
    rows.set(row.id, row);
  };
  return {
    add: row => {
      if (rows.has(row.id)) {
        throw new Error('There is a row with this id.');
      }
      set(row);
    },
    get: id => rows.get(id),
    set,
    remove: id => {
      rows.delete(id);
    },
    all: () => [...rows.values()],
  };
}

type PendingPart = Pick<Store, 'addPending' | 'takePending' | 'removeExpired'>;

function pendingPart(): PendingPart {
  const table = createTable<StoredPending>();
  return {
    addPending: async row => {
      await Promise.resolve();
      table.add(row);
    },
    takePending: async id => {
      await Promise.resolve();
      const row = table.get(id);
      table.remove(id);
      return row;
    },
    removeExpired: async now => {
      await Promise.resolve();
      for (const { id, expiresAt } of table.all()) {
        if (expiresAt < now) {
          table.remove(id);
        }
      }
    },
  };
}

const timeOf = ({ dueAt }: StoredSignIn): number => Date.parse(dueAt ?? '');

type ReadPart = Pick<Store, 'get' | 'list' | 'listDue'>;

const readPart = (table: Table<StoredSignIn>): ReadPart => ({
  get: async id => await Promise.resolve(table.get(id)),
  list: async owner =>
    await Promise.resolve(
      table.all().filter(({ ownerId }) => ownerId === owner),
    ),
  listDue: async (now, limit) => {
    await Promise.resolve();
    return table
      .all()
      .filter(({ dueAt }) => dueAt !== undefined && dueAt <= now)
      .toSorted((one, other) => timeOf(one) - timeOf(other))
      .slice(0, limit);
  },
});

function signInPart(): Omit<Store, keyof PendingPart> {
  const table = createTable<StoredSignIn>();
  return {
    ...readPart(table),
    add: async row => {
      await Promise.resolve();
      table.add(row);
    },
    replace: async (next, version) => {
      await Promise.resolve();
      const isSame = table.get(next.id)?.version === version;
      if (isSame) {
        table.set(next);
      }
      return isSame;
    },
    remove: async id => {
      await Promise.resolve();
      table.remove(id);
    },
  };
}

/** A store for tests. It keeps everything in memory, and forgets it when the process ends. */
export function memoryStore(): Store {
  return { ...pendingPart(), ...signInPart() };
}
