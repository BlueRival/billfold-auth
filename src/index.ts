// The entry point for a host, and for a package that is a transport or a storage.

import type { Connection, Result } from '@billfold/server';
import { refuse, refuseMethod } from './answers';
import { callback } from './callback';
import type { FindOwner, Handler } from './contract';
import { refreshDue } from './due';
import { readSettings } from './settings';
import type { AuthSettings, Context, SignInRef } from './settings';
import { connect, endSignIn, listSignIns } from './sign-ins';
import type { ConnectSettings, SignIn } from './sign-ins';
import { start } from './start';

export type {
  FindOwner,
  Handler,
  Store,
  StoredPending,
  StoredSignIn,
} from './contract';
export type { AuthSettings, ConnectorSettings, SignInRef } from './settings';
export type { ConnectSettings, SignIn } from './sign-ins';
export type { Key } from './vault';

/** Signs users in to their accounting systems, and keeps the sign-ins. */
export interface Auth extends Handler {
  /** The sign-ins of an owner. */
  signIns(ownerId: string): Promise<readonly SignIn[]>;
  /** Opens a handle to the books of one company. Its credentials are refreshed and saved. */
  connect(settings: ConnectSettings): Promise<Result<Connection>>;
  /** Ends a sign-in at the accounting system where that is possible, and removes it. */
  endSignIn(ref: SignInRef): Promise<Result<void>>;
  /** Refreshes the sign-ins that nobody uses. Run it on a schedule, for example every hour. */
  refreshDue(): Promise<void>;
}

const START = /^\/sign-in\/(?<name>[^/]+)$/u;

async function answer(
  context: Context,
  request: Request,
  findOwner: FindOwner,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  const { basePath } = context;
  const path = pathname.startsWith(`${basePath}/`)
    ? pathname.slice(basePath.length)
    : '';
  const { method } = request;
  if (path === '/callback') {
    return method === 'GET'
      ? await callback(context, request, findOwner)
      : refuseMethod('GET');
  }
  const name = START.exec(path)?.groups?.['name'];
  if (name === undefined) {
    return refuse('not_found');
  }
  return method === 'POST'
    ? await start(context, request, { name, findOwner })
    : refuseMethod('POST');
}

/** Checks the settings, and gives what a host and its transport use. It starts nothing. */
export function createAuth(settings: AuthSettings): Auth {
  const context = readSettings(settings);
  return {
    baseUrl: context.baseUrl,
    handle: async (request, ownerId) => await answer(context, request, ownerId),
    signIns: async ownerId => await listSignIns(context, ownerId),
    connect: async asked => await connect(context, asked),
    endSignIn: async ref => await endSignIn(context, ref),
    refreshDue: async () => {
      await refreshDue(context);
    },
  };
}
