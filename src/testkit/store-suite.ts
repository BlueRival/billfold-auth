// The suite for a storage: the rules of the interface `Store`, on a real database.

import { Instant } from '@billfold/server';
import type { Store, StoredPending, StoredSignIn } from '../contract';
import { runChecks, same } from './issue';
import type { Check, Issue } from './issue';

export interface StoreSuiteSetup {
  /** Gives a store with no rows in it. It is called once for each check. */
  readonly open: () => Promise<Store>;
}

const AT_ONCE = 20;
const LONGEST_OWNER = 255;
const LARGEST_DATA = 1_048_576;

const EARLY = Instant.parse('2026-01-01T00:00:00.000Z');
const NOON = Instant.parse('2026-01-01T12:00:00.000Z');
const LATE = Instant.parse('2026-01-01T12:00:00.001Z');

const pending = (id: string, expiresAt = NOON): StoredPending => ({
  id,
  expiresAt,
  data: `data of ${id}`,
});

const signIn = (
  id: string,
  change: Partial<StoredSignIn> = {},
): StoredSignIn => ({
  id,
  ownerId: 'owner-1',
  version: 1,
  data: `data of ${id}`,
  ...change,
});

// One letter with an accent, as one character and as two, and what else a database may take for
// the same text.
const ALIKE = [
  'a',
  'A',
  'a ',
  ' a',
  String.fromCodePoint(0xe1),
  `a${String.fromCodePoint(0x301)}`,
];

async function addAll(
  store: Store,
  rows: readonly StoredSignIn[],
): Promise<void> {
  for (const row of rows) {
    await store.add(row);
  }
}

const idsOf = (rows: readonly StoredSignIn[]): readonly string[] =>
  rows.map(({ id }) => id);

const takesOnce: Check<Store> = async store => {
  await store.addPending(pending('one'));
  await store.addPending(pending('two'));
  const taken = await Promise.all(
    Array.from({ length: AT_ONCE }, async () => await store.takePending('one')),
  );
  const given = taken.filter(row => row !== undefined);
  return [
    ...same(`of ${String(AT_ONCE)} calls at once`, given, [pending('one')]),
    ...same('a call after them', await store.takePending('one'), undefined),
    ...same('another one', await store.takePending('two'), pending('two')),
  ];
};

const removesExpired: Check<Store> = async store => {
  await store.addPending(pending('early', EARLY));
  await store.addPending(pending('now', NOON));
  await store.addPending(pending('late', LATE));
  await store.removeExpired(NOON);
  return [
    ...same('one before', await store.takePending('early'), undefined),
    ...same('one at', await store.takePending('now'), pending('now', NOON)),
    ...same(
      'one after',
      await store.takePending('late'),
      pending('late', LATE),
    ),
  ];
};

const givesBack: Check<Store> = async store => {
  const wide = String.fromCodePoint(0x1f4d2);
  const rows = [
    signIn('plain'),
    signIn('due', { dueAt: LATE, version: 7 }),
    signIn('large', { data: 'x'.repeat(LARGEST_DATA) }),
    signIn('long', { ownerId: wide.repeat(LONGEST_OWNER) }),
  ];
  await addAll(store, rows);
  const found = await Promise.all(
    rows.map(async ({ id }) => await store.get(id)),
  );
  return [
    ...rows.flatMap((row, index) => same(row.id, found[index], row)),
    ...same('one that is not there', await store.get('none'), undefined),
  ];
};

const tellsApart: Check<Store> = async store => {
  await addAll(
    store,
    ALIKE.map(text => signIn(`id ${text}.`, { ownerId: text })),
  );
  const lists = await Promise.all(
    ALIKE.map(async text => idsOf(await store.list(text))),
  );
  return [
    ...ALIKE.flatMap((text, index) =>
      same(`the owner ${JSON.stringify(text)}`, lists[index], [`id ${text}.`]),
    ),
    ...same('an owner without one', await store.list('b'), []),
  ];
};

const listsOwner: Check<Store> = async store => {
  await addAll(store, [
    signIn('one'),
    signIn('two'),
    signIn('other', { ownerId: 'owner-2' }),
  ]);
  const found = idsOf(await store.list('owner-1')).toSorted((one, other) =>
    one.localeCompare(other),
  );
  return same('the sign-ins of the owner', found, ['one', 'two']);
};

const listsDue: Check<Store> = async store => {
  await addAll(store, [
    signIn('late', { dueAt: LATE }),
    signIn('now', { dueAt: NOON }),
    signIn('never'),
    signIn('early', { dueAt: EARLY }),
  ]);
  return [
    ...same('those due', idsOf(await store.listDue(NOON, 9)), ['early', 'now']),
    ...same('the first one', idsOf(await store.listDue(LATE, 1)), ['early']),
  ];
};

const replaces: Check<Store> = async store => {
  const next = signIn('one', { version: 2, data: 'new' });
  await addAll(store, [signIn('one', { dueAt: NOON }), signIn('two')]);
  return [
    ...same('another version', await store.replace(next, 2), false),
    ...same('the same version', await store.replace(next, 1), true),
    ...same('the row after it', await store.get('one'), next),
    ...same('another row', await store.get('two'), signIn('two')),
    ...same('no row', await store.replace(signIn('none'), 1), false),
    ...same('no row after it', await store.get('none'), undefined),
  ];
};

const replacesOnce: Check<Store> = async store => {
  await store.add(signIn('one'));
  const rows = Array.from({ length: AT_ONCE }, (_, index) =>
    signIn('one', { version: 2, data: `writer ${String(index)}` }),
  );
  const answers = await Promise.all(
    rows.map(async row => await store.replace(row, 1)),
  );
  const winners = rows.filter((_, index) => answers[index] === true);
  return [
    ...same(`of ${String(AT_ONCE)} calls at once`, winners.length, 1),
    ...same('the row after them', await store.get('one'), winners[0]),
  ];
};

const removes: Check<Store> = async store => {
  await addAll(store, [signIn('one'), signIn('ONE')]);
  await store.remove('one');
  await store.remove('one');
  return [
    ...same('the row', await store.get('one'), undefined),
    ...same('another one', await store.get('ONE'), signIn('ONE')),
  ];
};

const CHECKS: Readonly<Record<string, Check<Store>>> = {
  'takePending gives a row to one caller only': takesOnce,
  'removeExpired removes what expired before the time': removesExpired,
  'add and get keep a row as it is': givesBack,
  'ids and owners are compared byte for byte': tellsApart,
  'list gives the rows of the owner': listsOwner,
  'listDue gives what is due, the earliest first': listsDue,
  'replace writes only over the same version': replaces,
  'replace lets one writer win': replacesOnce,
  'remove removes one row, and none is no error': removes,
};

/** Checks a storage. Run it on a real database. */
export async function runStoreSuite({
  open,
}: StoreSuiteSetup): Promise<readonly Issue[]> {
  return await runChecks(CHECKS, open);
}
