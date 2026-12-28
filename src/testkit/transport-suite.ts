// The suite for a transport: the rules of the interface `Handler`, in the real framework, with
// requests over a local port.

import { request as send } from 'node:http';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { buffer } from 'node:stream/consumers';
import type { FindOwner, Handler } from '../contract';
import { runChecks, same } from './issue';
import type { Check, Issue } from './issue';

export interface MountSettings {
  readonly handler: Handler;
  /** The path to mount the transport at. */
  readonly path: string;
  /** What the host gives the transport to find the owner of a request. */
  readonly ownerOf: FindOwner;
  /** True: the host reads each body as JSON before the transport gets the request. */
  readonly readsBodyFirst: boolean;
}

export interface Mounted {
  /** The port of 127.0.0.1 that the server listens on. */
  readonly port: number;
  readonly close: () => Promise<void>;
}

export interface TransportSuiteSetup {
  /**
   * Starts a server of the framework on 127.0.0.1, with the transport mounted. Its own handling
   * of errors must answer with the status 500.
   */
  readonly mount: (settings: MountSettings) => Promise<Mounted>;
}

type Mount = TransportSuiteSetup['mount'];

const PATH = '/app/billfold';
const BASE_URL = `https://app.example.com${PATH}`;
const FAILED = 500;

interface Asked {
  readonly method?: string;
  /** The path below the place where the transport is mounted, with the query. */
  readonly target?: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** The bytes, in hexadecimal digits. */
  readonly body?: string;
}

interface Answered {
  readonly status: number | undefined;
  readonly headers: Readonly<IncomingHttpHeaders>;
  /** The bytes, in hexadecimal digits. */
  readonly body: string;
}

/** Sends the request as it is given. `fetch` would not send another Host. */
async function ask(
  port: number,
  { method = 'GET', target = '/callback', headers = {}, body = '' }: Asked,
): Promise<Answered> {
  const message = await new Promise<IncomingMessage>((resolve, reject) => {
    const path = `${PATH}${target}`;
    const options = { host: '127.0.0.1', port, method, path, headers };
    send({ ...options, agent: false }, resolve)
      .on('error', reject)
      .end(Buffer.from(body, 'hex'));
  });
  const { statusCode: status } = message;
  return {
    status,
    headers: message.headers,
    body: (await buffer(message)).toString('hex'),
  };
}

/** What the handler of the suite got. */
interface Got {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly owner: string | undefined;
}

interface Host {
  readonly answer?: () => Response;
  readonly ownerOf?: FindOwner;
  /** The handler asks for the owner. */
  readonly asksOwner?: boolean;
  readonly readsBodyFirst?: boolean;
}

interface Exchange {
  readonly got: readonly Got[];
  readonly answered: Answered;
}

const noContent = (): Response => new Response(null, { status: 204 });
const nobody: FindOwner = async () => {
  await Promise.resolve();
  return undefined;
};

/** Mounts the transport, sends one request, and closes the server. */
async function exchange(
  mount: Mount,
  asked: Asked,
  {
    answer = noContent,
    ownerOf = nobody,
    asksOwner = false,
    readsBodyFirst = false,
  }: Host = {},
): Promise<Exchange> {
  const got: Got[] = [];
  const handler: Handler = {
    baseUrl: BASE_URL,
    handle: async (request, ownerId) => {
      const { method, url } = request;
      const headers = Object.fromEntries(request.headers);
      const body = Buffer.from(await request.arrayBuffer()).toString('hex');
      const owner = asksOwner ? await ownerId() : undefined;
      got.push({ method, url, headers, body, owner });
      return answer();
    },
  };
  const server = await mount({ handler, path: PATH, ownerOf, readsBodyFirst });
  try {
    return { got, answered: await ask(server.port, asked) };
  } finally {
    await server.close();
  }
}

const passesAddress: Check<Mount> = async mount => {
  const target = '/sign-in/books?a=1&a=2&b=%20x+y%2F&c';
  const headers = {
    host: 'evil.example',
    'x-forwarded-host': 'evil.example',
    'x-forwarded-proto': 'http',
  };
  const { got } = await exchange(mount, { target, headers });
  return same(
    'the address',
    got.map(({ url }) => url),
    [`${BASE_URL}${target}`],
  );
};

// Bytes that are no text in UTF-8, and line ends that a parser may change.
const BYTES = '00fffe0d0a0d227bc32800';

const passesRequest: Check<Mount> = async mount => {
  const headers = {
    'content-type': 'application/octet-stream',
    'x-signature': 'abc=',
    cookie: 'one=1; two=2',
  };
  const { got } = await exchange(mount, {
    method: 'POST',
    headers,
    body: BYTES,
  });
  const [first] = got;
  const names = Object.keys(headers);
  return [
    ...same('the method', first?.method, 'POST'),
    ...same('the body', first?.body, BYTES),
    ...same(
      'the headers',
      names.map(name => first?.headers[name]),
      Object.values(headers),
    ),
  ];
};

const neverRebuilds: Check<Mount> = async mount => {
  // Parsed and written again, this text would lose its spaces.
  const body = Buffer.from('{ "a":  1 }').toString('hex');
  const headers = { 'content-type': 'application/json' };
  const asked = { method: 'POST', headers, body };
  const { got, answered } = await exchange(mount, asked, {
    readsBodyFirst: true,
  });
  const [first] = got;
  return first === undefined
    ? same('the status without the bytes', answered.status, FAILED)
    : same('the body', first.body, body);
};

const asksOwnerLate: Check<Mount> = async mount => {
  let calls = 0;
  const ownerOf: FindOwner = async () => {
    calls += 1;
    return await Promise.resolve('owner-1');
  };
  await exchange(mount, {}, { ownerOf });
  const before = calls;
  const asked = await exchange(mount, {}, { ownerOf, asksOwner: true });
  const none = await exchange(mount, {}, { asksOwner: true });
  return [
    ...same('calls of ownerOf that nobody asked for', before, 0),
    ...same('the owner', asked.got[0]?.owner, 'owner-1'),
    ...same('the owner when there is none', none.got[0]?.owner, undefined),
    ...same('requests without an owner', none.got.length, 1),
  ];
};

const sendsAnswer: Check<Mount> = async mount => {
  const cookies = ['one=1; Path=/; HttpOnly', 'two=2; Path=/'];
  const answer = (): Response => {
    const headers = new Headers({
      'content-type': 'application/octet-stream',
      location: 'https://books.example/?a=1',
    });
    for (const cookie of cookies) {
      headers.append('set-cookie', cookie);
    }
    return new Response(Buffer.from(BYTES, 'hex'), { status: 303, headers });
  };
  const { answered } = await exchange(mount, {}, { answer });
  const { status, headers, body } = answered;
  return [
    ...same('the status', status, 303),
    ...same('the cookies', headers['set-cookie'], cookies),
    ...same('a header', headers.location, 'https://books.example/?a=1'),
    ...same('the type', headers['content-type'], 'application/octet-stream'),
    ...same('the body', body, BYTES),
  ];
};

const failsToAnswer = (): Response => {
  throw new Error('A mock of a database that is down.');
};
const failsToFind: FindOwner = async () =>
  await Promise.reject(new Error('A mock of a session that cannot be read.'));

const handsOnErrors: Check<Mount> = async mount => {
  const failed = await exchange(mount, {}, { answer: failsToAnswer });
  const noOwner = await exchange(
    mount,
    {},
    { ownerOf: failsToFind, asksOwner: true },
  );
  return [
    ...same('an error of handle', failed.answered.status, FAILED),
    ...same('an error of ownerOf', noOwner.answered.status, FAILED),
  ];
};

const CHECKS: Readonly<Record<string, Check<Mount>>> = {
  'the address is baseUrl, the path below it, and the query': passesAddress,
  'the method, the headers and the bytes of the body arrive': passesRequest,
  'a body that was read before is never rebuilt': neverRebuilds,
  'ownerOf is called only when it is asked for': asksOwnerLate,
  'the status, each header and the bytes of the body are sent': sendsAnswer,
  'an error goes to the framework': handsOnErrors,
};

/** Checks a transport. Run it in the real framework. */
export async function runTransportSuite({
  mount,
}: TransportSuiteSetup): Promise<readonly Issue[]> {
  return await runChecks(CHECKS, async () => await Promise.resolve(mount));
}
