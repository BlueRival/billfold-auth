import { BillfoldUsageError } from '@billfold/server';
import type {
  Clock,
  ConnectArguments,
  Connector,
  Logger,
  Options,
} from '@billfold/server';
import { z } from 'zod';
import { SYSTEM_CLOCK } from './clock';
import type { Store } from './contract';
import { createVault, Key } from './vault';
import type { Vault } from './vault';

/** One accounting system that a user can sign in to. */
export interface ConnectorSettings {
  readonly connector: Connector;
  /**
   * The registration of the app at the accounting system, such as its client id and secret. A
   * function of the owner, when each customer brings a registration of their own.
   */
  readonly options: Options | ((ownerId: string) => Options | Promise<Options>);
}

/** Names one sign-in and whose it is. */
export interface SignInRef {
  readonly ownerId: string;
  readonly signInId: string;
}

type Services = Pick<ConnectArguments, 'fetch' | 'clock' | 'logger'>;

export interface AuthSettings extends Services {
  /** Where the routes are, as a browser sees them, for example `https://app.example.com/billfold`. */
  readonly baseUrl: string;
  /** Where the user goes after a sign-in. */
  readonly returnUrl: string;
  /** By a name of your own, which is part of the address that starts a sign-in. */
  readonly connectors: Readonly<Record<string, ConnectorSettings>>;
  readonly store: Store;
  /** Encrypt what is stored. The first one is the newest, and closes what is written. */
  readonly keys: readonly Key[];
  /** Called when only the user can bring a sign-in back, by signing in again. It can be called twice. */
  readonly onSignInEnded?: (ended: SignInRef) => Promise<void> | void;
}

/** What every part of this package works with. */
export interface Context {
  readonly baseUrl: string;
  /** The path of `baseUrl`, without a slash at its end. */
  readonly basePath: string;
  readonly returnUrl: string;
  readonly connectors: ReadonlyMap<string, ConnectorSettings>;
  readonly store: Store;
  readonly vault: Vault;
  readonly clock: Clock;
  readonly logger: Logger;
  /** What core gets with every call. */
  readonly services: Services;
  readonly onSignInEnded: (ended: SignInRef) => Promise<void> | void;
}

const WebAddress = z.url({ protocol: /^https?$/u });

const Checked = z.object({
  baseUrl: WebAddress.refine(text => !/[?#]/u.test(text), {
    error: 'It has no query and no "#".',
  }).transform(text => text.replace(/\/+$/u, '')),
  returnUrl: WebAddress,
  connectors: z
    .record(
      z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/u, {
        error:
          'A name has 1 to 64 characters: small letters, digits, "-" and "_".',
      }),
      z.object({
        connector: z.looseObject({}),
        options: z.union([
          z.record(z.string(), z.string()),
          z.instanceof(Function),
        ]),
      }),
    )
    .refine(named => Object.keys(named).length > 0, {
      error: 'Give at least one connector.',
    }),
  store: z.looseObject({}),
  keys: z
    .tuple([Key], Key)
    .refine(keys => new Set(keys.map(({ id }) => id)).size === keys.length, {
      error: 'Two keys have the same id.',
    }),
  onSignInEnded: z.instanceof(Function).exactOptional(),
});

const doNothing = (): void => undefined;

const SILENT: Logger = {
  debug: doNothing,
  info: doNothing,
  warn: doNothing,
  error: doNothing,
};

/** Checks the settings of a host, and fills in what it left out. */
export function readSettings(settings: AuthSettings): Context {
  const checked = Checked.safeParse(settings);
  if (!checked.success) {
    const issues = checked.error.issues.map(
      ({ path, message }) => `"${path.join('.')}": ${message}`,
    );
    throw new BillfoldUsageError(
      `The settings of createAuth are wrong. ${issues.join(' ')}`,
    );
  }
  const { baseUrl, returnUrl, keys } = checked.data;
  const { fetch, clock = SYSTEM_CLOCK, logger = SILENT } = settings;
  return {
    baseUrl,
    basePath: new URL(baseUrl).pathname.replace(/\/$/u, ''),
    returnUrl,
    connectors: new Map(Object.entries(settings.connectors)),
    store: settings.store,
    vault: createVault(keys),
    clock,
    logger,
    services: { clock, logger, ...(fetch === undefined ? {} : { fetch }) },
    onSignInEnded: settings.onSignInEnded ?? doNothing,
  };
}

/** The connector with its options for this owner. */
export interface Chosen {
  readonly connector: Connector;
  readonly options: Options;
}

export async function choose(
  { connectors }: Context,
  name: string,
  ownerId: string,
): Promise<Chosen | undefined> {
  const found = connectors.get(name);
  if (found === undefined) {
    return undefined;
  }
  const { connector, options } = found;
  return {
    connector,
    options: typeof options === 'function' ? await options(ownerId) : options,
  };
}
