// The cookie that ties a sign-in to the browser that started it. Written from
// https://datatracker.ietf.org/doc/html/rfc6265#section-4.1 and
// https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie.

import type { Context } from './settings';

type Place = Pick<Context, 'baseUrl' | 'basePath'>;

const NAME_LENGTH = 16;

/** Named after the pending sign-in, so that two tabs do not disturb each other. */
const nameOf = (pendingId: string): string =>
  `billfold-${pendingId.slice(0, NAME_LENGTH)}`;

interface NewCookie {
  readonly pendingId: string;
  readonly value: string;
  readonly seconds: number;
}

/** `Lax`, because the user comes back by a link of another site. */
export function writeCookie(
  { baseUrl, basePath }: Place,
  { pendingId, value, seconds }: NewCookie,
): string {
  return [
    `${nameOf(pendingId)}=${value}`,
    `Path=${basePath === '' ? '/' : basePath}`,
    `Max-Age=${String(seconds)}`,
    'HttpOnly',
    'SameSite=Lax',
    ...(baseUrl.startsWith('https:') ? ['Secure'] : []),
  ].join('; ');
}

export function removeCookie(place: Place, pendingId: string): string {
  return writeCookie(place, { pendingId, value: '', seconds: 0 });
}

export function readCookie(
  header: string | null,
  pendingId: string,
): string | undefined {
  const start = `${nameOf(pendingId)}=`;
  return header
    ?.split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(start))
    ?.slice(start.length);
}
