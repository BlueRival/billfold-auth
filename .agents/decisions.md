# Decisions

The design is `.agents/auth.md` in https://github.com/BlueRival/billfold. This file holds what was decided while it was built.

## Saved text

- The whole text of a row is encrypted, not only the credentials, so a store learns the owner, the version and the time only.
- The text is `1.<key id>.<random value>.<text and tag>`. The kind of the row, its id and its owner are part of the check.
- A key is 32 bytes as base64 text, because a host keeps it in an environment variable. A key that is missing is an error of
  the host and is named in it.
- The text has a `layout` number. A change that older code cannot read gets a new number.

## Sign-ins

- `signInId` is a random UUID. A text that is none never reaches the store, because it can come from a request.
- `endSignIn` always removes the sign-in. When the accounting system does not answer, only the log says so: a user who ends
  a sign-in must not keep it.
- A cookie is `Secure` only when `baseUrl` is https, so development on `http://localhost` does not depend on what a browser does
  with a `Secure` cookie there.
- `POST /webhooks/<name>` is reserved and answers 404.

## Refreshing

- A server marks the row before it asks the accounting system, and the others wait. It is `replace` that decides who was first.
- A server that waits looks every 500 milliseconds. It takes over when the same version has stayed for 40 seconds by its own
  clock: core ends a refresh after 20 seconds, and marking may take 10.
- After the refresh the new text is saved only while the row still has the credentials that were refreshed. When the user has
  signed in again meanwhile, the newer ones stay.
- A refresh that gives the same text back makes the row due at once, and `refreshDue` finds out why.
- A row that cannot be read is logged and left as it is. It does not hold up the others.

## Tests

- Several servers are several calls of `createAuth` on one store and one mock clock.
- What cannot be prevented: a server that stops after the accounting system answered and before the text is saved. The user has
  to sign in again.
