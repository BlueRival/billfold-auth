// Wrong uses of the package that must not compile. Each ends with a comment that says so, and
// lint/must-not-compile.mts checks that the compiler reports an error on each such line and
// on no other. It is type checked, never run.

import type { Auth, Store } from '@billfold/auth';
import * as everything from '@billfold/auth';

export const only: 'createAuth' =
  'createAuth' satisfies keyof typeof everything;

export const more: keyof typeof everything = 'memoryStore'; // does not compile: the store in memory is for tests, and comes from the testkit

export async function use(auth: Auth, signInId: string): Promise<void> {
  await auth.endSignIn({ signInId }); // does not compile: the owner has to be named
}

const doNothing = async (): Promise<void> => {
  await Promise.resolve();
};

export const partial: Store = { remove: doNothing }; // does not compile: a store has every method
