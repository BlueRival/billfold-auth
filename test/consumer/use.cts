// A user's file that loads the package with require. It is type checked, never run.

import type { Handler, Store } from '@billfold/auth';
import { createAuth } from '@billfold/auth';
import { memoryStore } from '@billfold/auth/testkit';

export const store: Store = memoryStore();

export const handler: Handler = createAuth({
  baseUrl: 'https://app.example.com/billfold',
  returnUrl: 'https://app.example.com/settings',
  connectors: {},
  store,
  keys: [],
});
