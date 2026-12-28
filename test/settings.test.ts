import { BillfoldUsageError } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createAuth } from '../src/index';
import type { AuthSettings } from '../src/index';
import { memoryStore } from '../src/testkit/memory-store';
import { BASE_URL, is, KEY, mockHost } from './mock';

// What plain JavaScript can pass, where the compiler stops TypeScript.
const asSettings = z.custom<AuthSettings>(() => true);

const { connector } = mockHost();
const GOOD = {
  baseUrl: BASE_URL,
  returnUrl: 'https://app.example.com/settings',
  connectors: { books: { connector, options: {} } },
  store: memoryStore(),
  keys: [KEY],
};

describe('createAuth', () => {
  it.each([
    ['baseUrl', { baseUrl: '/billfold' }],
    ['baseUrl', { baseUrl: `${BASE_URL}?a=1` }],
    ['returnUrl', { returnUrl: 'javascript:alert(1)' }],
    ['connectors', { connectors: {} }],
    ['connectors.My Books', { connectors: { 'My Books': { connector } } }],
    ['store', { store: undefined }],
    ['keys.0', { keys: [] }],
    ['keys', { keys: [KEY, KEY] }],
    ['keys.0.key', { keys: [{ id: 'one', key: 'c2hvcnQ=' }] }],
    ['onSignInEnded', { onSignInEnded: 'tell' }],
  ])('names the setting %s that is wrong', (name, change) => {
    const run = () => createAuth(asSettings.parse({ ...GOOD, ...change }));
    expect(run).toThrow(BillfoldUsageError);
    expect(run).toThrow(`"${name}"`);
  });

  it('never repeats a key in its error', () => {
    const keys = [{ id: 'one', key: 'a-key-that-is-wrong' }];
    const run = () => createAuth({ ...GOOD, keys });
    expect(run).toThrow(BillfoldUsageError);
    expect(run).not.toThrow(/a-key-that-is-wrong/u);
  });

  it.each(['https://app.example.com/', 'https://app.example.com/a/b//'])(
    'answers below %s',
    async baseUrl => {
      const auth = createAuth({ ...GOOD, baseUrl });
      expect(auth.baseUrl).toBe(baseUrl.replace(/\/+$/u, ''));
      const request = new Request(`${auth.baseUrl}/callback`);
      const { status, headers } = await auth.handle(request, is());
      expect(status).toBe(303);
      expect(headers.get('location')).toBe(
        'https://app.example.com/settings?error=validation_failed',
      );
    },
  );
});
