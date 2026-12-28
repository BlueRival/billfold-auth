# @billfold/auth

<img src="https://bluerival.com/oss/billfold/_assets/_mascot/icon_center_300.png" alt="The Billfold emperor penguin" width="180" align="right">

[![Release](https://github.com/BlueRival/billfold-auth/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/billfold-auth/actions/workflows/release.yml)
[![codecov](https://codecov.io/gh/BlueRival/billfold-auth/branch/main/graph/badge.svg)](https://codecov.io/gh/BlueRival/billfold-auth)
[![Quality Gate Status](https://sonarqube.us/api/project_badges/measure?project=BlueRival_billfold-auth&metric=alert_status)](https://sonarqube.us/summary/new_code?id=BlueRival_billfold-auth)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/billfold-auth/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/billfold-auth)
[![Socket Badge](https://badge.socket.dev/npm/package/@billfold/auth)](https://badge.socket.dev/npm/package/@billfold/auth)

**Signs your customers in to their accounting systems, saves the sign-ins encrypted, and keeps them alive.**

[Documentation](https://bluerival.com/oss/billfold/auth) | [Change log](https://github.com/BlueRival/billfold-auth/blob/main/CHANGELOG.md)

A customer connected their books in spring. In autumn a report comes back empty, because the sign-in ran out while nobody
used it. With this package, a sign-in is refreshed long before that day, by one server at a time, and you are told when
only the customer can bring it back. It is an optional part of [Billfold](https://bluerival.com/oss/billfold), for the
code of a web application on Node.js.

- **Runs inside your application:** three functions answer the requests. There is no service to run next to it.
- **Any framework, any database:** you connect both through two small interfaces, and a suite checks each of them.
- **Encrypted:** your database gets AES-256-GCM text only, bound to its row and its owner.
- **One refresh at a time:** servers that need the same sign-in at once ask the accounting system once.
- **Typed:** ships its types, for `import` and for `require`.

<br clear="right">

## Install

```sh
npm install @billfold/server @billfold/auth
```

Node.js 22.18.0 or newer. You also need a connector, for example `@billfold/xero`.

## Quick start

```ts
import { createAuth } from '@billfold/auth';
import { memoryStore } from '@billfold/auth/testkit';
import { xero } from '@billfold/xero';

const auth = createAuth({
  baseUrl: 'https://app.example.com/billfold', // Where the routes are, as a browser sees them.
  returnUrl: 'https://app.example.com/settings', // Where the user goes after a sign-in.
  connectors: {
    xero: {
      connector: xero,
      options: {
        clientId: 'your client ID',
        clientSecret: 'your client secret',
      },
    },
  },
  store: memoryStore(), // For a first try. It forgets everything when the process ends.
  keys: [{ id: '2026-12', key: process.env.BILLFOLD_KEY ?? '' }], // openssl rand -base64 32
});

// Give it every request below /billfold, and a function that says who is signed in to your application.
export const answer = (
  request: Request,
  accountId?: string,
): Promise<Response> => auth.handle(request, async () => accountId);
```

A form on your settings page starts a sign-in:

```html
<form method="post" action="/billfold/sign-in/xero?access=read">
  <button>Connect Xero</button>
</form>
```

The user comes back to `returnUrl` with `signInId` in the query. Then open the books:

```ts
const [signIn] = await auth.signIns(accountId);
const books = await auth.connect({
  ownerId: accountId,
  signInId: signIn.signInId,
  companyId: signIn.companies[0].companyId,
});
if (books.ok) {
  const company = await books.value.company.get();
}
```

Register `<baseUrl>/callback` as the redirect address of your app at each accounting system.

## Functions

| Export                                           | What it does                                                   |
| ------------------------------------------------ | -------------------------------------------------------------- |
| [`createAuth`](#createauth)                      | Checks the settings, and gives the functions below.            |
| [`auth.handle`](#authhandle)                     | Answers the requests of a sign-in.                             |
| [`auth.signIns`](#authsignins)                   | Lists the sign-ins of an owner.                                |
| [`auth.connect`](#authconnect)                   | Opens the books of one company with a saved sign-in.           |
| [`auth.endSignIn`](#authendsignin)               | Ends a sign-in, and removes it.                                |
| [`auth.refreshDue`](#authrefreshdue)             | Refreshes the sign-ins that nobody uses. Run it on a schedule. |
| [`Store`](#store)                                | The interface to your database.                                |
| [`Handler`](#handler)                            | The interface to your web framework.                           |
| [`@billfold/auth/testkit`](#billfoldauthtestkit) | A suite for each interface, and a store in memory for tests.   |

## Usage

```ts
import { createAuth } from '@billfold/auth'; // or: const { createAuth } = require('@billfold/auth');
import type {
  Auth,
  AuthSettings,
  Handler,
  SignIn,
  Store,
} from '@billfold/auth';
```

The owner of a sign-in is a user or an account of your application. You name the owner with an id of your own, 1 to 255
characters long. Each function that takes a `signInId` takes the `ownerId` too, and gives `not_found` when they do not
belong together.

### createAuth

| Setting                    | What it is                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------ |
| `baseUrl`                  | Where the routes are, as a browser sees them.                                                          |
| `returnUrl`                | Where the user goes after a sign-in. No request can change it.                                         |
| `connectors`               | Each connector with its options, by a name of yours. `options` can be a function of the owner's id.    |
| `store`                    | Where the sign-ins are saved.                                                                          |
| `keys`                     | Encrypt what is saved. Put a new key first, and keep the older ones after it to read what they closed. |
| `onSignInEnded`            | Optional. Called when only the user can bring a sign-in back. It can be called twice for the same one. |
| `fetch`, `clock`, `logger` | Optional. The same as for `connect` of `@billfold/server`.                                             |

It throws a `BillfoldUsageError` that names each wrong setting. It starts nothing in the background.

### auth.handle

`handle(request, ownerId)` takes a `Request` and gives a `Response`, the classes of the web standard. `ownerId` is a
function that gives the id of the owner who is signed in to your application, or `undefined`.

| Route                           | What it does                                                                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST <baseUrl>/sign-in/<name>` | Sends the user to the accounting system. The query has `access` (`read` or `read_write`), and `signInId` to renew a sign-in. With `Accept: application/json` it answers `{ "url": "..." }`. |
| `GET <baseUrl>/callback`        | Takes the user back, saves the sign-in, and sends the user to `returnUrl` with `signInId`, or with `error` and an error code of `@billfold/server`.                                         |

A sign-in can be finished once, within an hour, and only in the browser that started it. A request that the browser marks as coming from another site is refused.

### auth.signIns

`signIns(ownerId)` gives a list of `{ signInId, connector, access, companies, status, endsAt }`. `status` is `ended` when the
user has to sign in again. `endsAt` is there when the accounting system says when an unused sign-in ends.

### auth.connect

`connect({ ownerId, signInId, companyId })` gives what `connect` of `@billfold/server` gives. It refreshes the credentials
when they need it and saves them. An ended sign-in gives `auth_required`.

### auth.endSignIn

`endSignIn({ ownerId, signInId })` ends the sign-in at the accounting system where that is possible, and removes it. When the
accounting system does not answer, it is removed all the same, and the logger gets `sign_in_not_revoked`.

### auth.refreshDue

`refreshDue()` refreshes each sign-in halfway to its end, and removes the ones that nobody finished. Run it every hour. Several
servers can run it at once. When an accounting system does not answer, its sign-ins are tried again an hour later.

### Store

Nine functions that save, find and remove rows: `addPending`, `takePending`, `removeExpired`, `add`, `get`, `list`, `listDue`,
`replace` and `remove`. The rules are in the comments of the type. Two of them decide whether it is safe: `takePending` and
`replace` each do their work in one step of the database, so that of two calls at once one succeeds.

### Handler

`{ baseUrl, handle }`. A framework that has `Request` and `Response` of the web standard calls `handle` directly. For another
one, build the address from `baseUrl`, the path below it and the query as it was sent, never from the `Host` header, and pass
the body as the bytes that arrived.

### @billfold/auth/testkit

```ts
import {
  memoryStore,
  runStoreSuite,
  runTransportSuite,
} from '@billfold/auth/testkit';

const issues = await runStoreSuite({
  open: async () => emptyStoreOnYourDatabase(),
});
// [] when the store keeps every rule, and otherwise what is wrong
```

`runStoreSuite` checks a store on your real database. `runTransportSuite({ mount })` starts your framework on a local port and
sends requests to it. Both run under any test runner.

## Contribute

[CONTRIBUTING.md](https://github.com/BlueRival/billfold-auth/blob/main/CONTRIBUTING.md) covers how to build and
test the package, how to open a pull request, who may merge it and how a change is released.

## Security

Report a vulnerability privately as described in
[SECURITY.md](https://github.com/BlueRival/billfold-auth/blob/main/SECURITY.md).

## License

Apache License 2.0. If you need a different license, write to oss@bluerival.com and we will discuss the details.

See [LICENSE](https://github.com/BlueRival/billfold-auth/blob/main/LICENSE) and [NOTICE](https://github.com/BlueRival/billfold-auth/blob/main/NOTICE).
