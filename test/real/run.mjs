// A real run of the installed package: import and require give the same functions, and a sign-in
// starts with a store in memory and a mock connector. Nothing here reaches a network. Any
// difference ends the run with an error. bin/real-run.mts runs it where the packed package is
// installed.

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createAuth } from '@billfold/auth';
import { memoryStore, runStoreSuite } from '@billfold/auth/testkit';

const require = createRequire(import.meta.url);
const required = require('@billfold/auth');
assert.deepEqual(Object.keys(required), ['createAuth']);
assert.equal(createAuth, required.createAuth);
assert.equal(memoryStore, require('@billfold/auth/testkit').memoryStore);
console.log('import and require give the same functions');

assert.deepEqual(await runStoreSuite({ open: async () => memoryStore() }), []);
console.log('the store suite runs');

const unused = async () => ({ ok: false });
const connector = {
  manifest: { id: 'mock', name: 'Mock Books', pkce: false },
  configFields: [],
  configure: () => ({
    ok: true,
    value: {
      auth: {
        classify: () => ({ kind: 'ok' }),
        signInUrl: ({ state }) => `https://books.example/?state=${state}`,
        exchange: unused,
        refresh: unused,
      },
      adapters: [],
      inspect: unused,
    },
  }),
};
const auth = createAuth({
  baseUrl: 'https://app.example.com/billfold',
  returnUrl: 'https://app.example.com/settings',
  connectors: { books: { connector, options: {} } },
  store: memoryStore(),
  keys: [{ id: 'one', key: Buffer.alloc(32, 1).toString('base64') }],
});
const answer = await auth.handle(
  new Request('https://app.example.com/billfold/sign-in/books?access=read', {
    method: 'POST',
  }),
  async () => 'owner-1',
);
assert.equal(answer.status, 303);
assert.match(answer.headers.get('location'), /^https:\/\/books\.example\//u);
console.log('a sign-in starts');
