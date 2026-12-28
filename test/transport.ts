// A transport for the server of Node.js itself, to try the suite on. A test can break one rule.

import { createServer } from 'node:http';
import { buffer } from 'node:stream/consumers';
import type { TransportSuiteSetup } from '../src/testkit';

type Mount = TransportSuiteSetup['mount'];

/** The rules of a transport that can be broken. */
export interface Faults {
  /** The address holds the Host that the client sent. */
  readonly trustsHost?: boolean;
  /** The body is parsed, and written again. */
  readonly rebuildsBody?: boolean;
  /** The owner is found for each request. */
  readonly findsOwnerFirst?: boolean;
  /** The headers of the answer are sent from a plain object. */
  readonly mergesCookies?: boolean;
  /** An error is answered as if nothing was found. */
  readonly hidesErrors?: boolean;
  /** The body is sent as text. */
  readonly sendsText?: boolean;
}

type SentHeaders = Readonly<
  Record<string, string | readonly string[] | undefined>
>;

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly headers: SentHeaders;
  /** In hexadecimal digits. */
  readonly body: string;
}

function toHeaders(sent: SentHeaders): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(sent)) {
    headers.set(name, [value ?? ''].flat().join(', '));
  }
  return headers;
}

const toText = (hex: string): string => Buffer.from(hex, 'hex').toString();

export const mountWith =
  (faults: Faults = {}): Mount =>
  async ({ handler, path, ownerOf, readsBodyFirst }) => {
    const answer = async ({ method, url, headers, body: sent }: Sent) => {
      const base =
        faults.trustsHost === true
          ? `https://${String(headers['host'])}${path}`
          : handler.baseUrl;
      if (readsBodyFirst && faults.rebuildsBody !== true) {
        throw new Error('Mount the transport before what reads the body.');
      }
      const body = readsBodyFirst
        ? JSON.stringify(JSON.parse(toText(sent)))
        : Buffer.from(sent, 'hex');
      if (faults.findsOwnerFirst === true) {
        await ownerOf();
      }
      const request = new Request(`${base}${url.slice(path.length)}`, {
        method,
        headers: toHeaders(headers),
        ...(method === 'GET' ? {} : { body }),
      });
      return await handler.handle(request, ownerOf);
    };
    const server = createServer((message, response) => {
      const send = async () => {
        const { status, headers, body } = await answer({
          method: message.method ?? '',
          url: message.url ?? '',
          headers: message.headers,
          body: (await buffer(message)).toString('hex'),
        });
        const bytes = new Uint8Array(await new Response(body).arrayBuffer());
        response.writeHead(
          status,
          [
            ...(faults.mergesCookies === true
              ? Object.entries(Object.fromEntries(headers))
              : headers),
          ].flat(),
        );
        response.end(
          faults.sendsText === true ? new TextDecoder().decode(bytes) : bytes,
        );
      };
      send().catch(() => {
        response.writeHead(faults.hidesErrors === true ? 404 : 500).end();
      });
    });
    await new Promise<void>(resolve => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    return {
      port: typeof address === 'object' ? (address?.port ?? 0) : 0,
      close: async () => {
        await new Promise(resolve => {
          server.close(resolve);
        });
      },
    };
  };
