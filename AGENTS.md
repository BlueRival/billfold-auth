# billfold-auth

The optional sign-in package of Billfold, published to npm as `@billfold/auth`. Its page is
https://bluerival.com/oss/billfold/auth. The core is https://github.com/BlueRival/billfold, published as
`@billfold/server`; `.agents/auth.md` there holds the design of this package, of the transports and of the storages.

## What is where

| Path | What it holds |
|---|---|
| `src/index.ts` | `createAuth`, the one export, and which route gets a request |
| `src/contract.ts` | The two interfaces: `Handler` for a transport, `Store` for a storage |
| `src/start.ts`, `src/callback.ts` | The two routes, with their security checks |
| `src/cookie.ts`, `src/secrets.ts`, `src/answers.ts`, `src/owner.ts` | What the routes use |
| `src/sign-ins.ts` | What the host's own code calls |
| `src/refresh.ts` | One refresh at a time, whichever server asks for it |
| `src/due.ts`, `src/schedule.ts` | Refreshing the sign-ins that nobody uses |
| `src/saved.ts`, `src/vault.ts` | What the text in a row holds, and its encryption |
| `src/testkit.ts`, `src/testkit` | The suite for each interface, and the store in memory |
| `test` | Unit tests, on a mock accounting system and a mock clock |
| `test/real` | A run of the packed package |
| `.agents/decisions.md` | What is decided, and why |

## Rules

- The design is settled in core's `.agents/auth.md`. A change to an interface or a route is made there first.
- This package names no web framework, no database and no accounting system.
- A store never gets a secret: credentials, sessions and random values are encrypted or hashed before it gets them.
- Nothing that a client sends makes `handle` throw. An error means a fault of the host.
- No answer holds a text of an accounting system, and no log holds a query, a cookie or credentials.
- No `any`, no `unknown`, no type assertion, no `!` after a value, no recursion, no comment that switches a check off.
  Data is read only, and expected outcomes are typed results, never throws.
- Tests come first, run without a network, and use mocks for every call to an accounting system.
- No secret, token or real customer data anywhere.
- ASCII characters only. Plain, direct English.

## Checks

`npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run typecheck:package`, `npm test`,
`npm run test:real`.

## Read when

| Read | When |
|---|---|
| `.agents/decisions.md` | Before changing anything in `src` |
| `.agents/change-code.md` | Changing code |
| `.agents/fix-bug.md` | Fixing a bug |
| `.agents/release.md` | Making or checking a release |
