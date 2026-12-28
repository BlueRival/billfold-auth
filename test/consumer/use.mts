// A user's file that loads the package with import. It is type checked, never run.

import type { Connector } from '@billfold/server';
import { createAuth } from '@billfold/auth';
import type { Auth, Handler, Store } from '@billfold/auth';
import { runStoreSuite, runTransportSuite } from '@billfold/auth/testkit';
import type { MountSettings, Mounted } from '@billfold/auth/testkit';

export const setUp = (connector: Connector, store: Store): Auth =>
  createAuth({
    baseUrl: 'https://app.example.com/billfold',
    returnUrl: 'https://app.example.com/settings',
    connectors: {
      books: {
        connector,
        options: async ownerId => {
          await Promise.resolve();
          return { clientId: ownerId };
        },
      },
    },
    store,
    keys: [{ id: '2026-12', key: 'the key as base64 text' }],
    onSignInEnded: ({ ownerId, signInId }) => {
      console.log(ownerId, signInId);
    },
  });

export const answer = async (
  auth: Handler,
  request: Request,
): Promise<Response> =>
  await auth.handle(request, async () => {
    await Promise.resolve();
    return 'owner-1';
  });

export const companyName = async (
  auth: Auth,
  signInId: string,
): Promise<string | undefined> => {
  const ownerId = 'owner-1';
  const [signIn] = await auth.signIns(ownerId);
  const companyId = signIn?.companies[0]?.companyId ?? '';
  const books = await auth.connect({ ownerId, signInId, companyId });
  if (!books.ok) {
    return undefined;
  }
  const company = await books.value.company.get();
  return company.ok ? company.value.name : undefined;
};

export const check = async (
  store: Store,
  mount: (settings: MountSettings) => Promise<Mounted>,
): Promise<number> => {
  const open = async (): Promise<Store> => await Promise.resolve(store);
  const inStore = await runStoreSuite({ open });
  const inTransport = await runTransportSuite({ mount });
  return inStore.length + inTransport.length;
};
