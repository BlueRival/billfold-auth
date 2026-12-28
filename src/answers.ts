import type { ErrorCode } from '@billfold/server';

// An answer names a sign-in, or sets a cookie of one, so nothing keeps it and no address of it
// is passed on.
const ALWAYS = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
};

const STATUS = {
  validation_failed: 400,
  auth_required: 401,
  permission_denied: 403,
  not_found: 404,
  internal: 500,
} as const satisfies Partial<Record<ErrorCode, number>>;

/** What a route can answer besides a redirect, by core's codes. */
export function refuse(error: keyof typeof STATUS): Response {
  return Response.json({ error }, { status: STATUS[error], headers: ALWAYS });
}

/** Answers a method that the route does not have. */
export function refuseMethod(allow: 'GET' | 'POST'): Response {
  return Response.json(
    { error: 'unsupported' },
    { status: 405, headers: { ...ALWAYS, allow } },
  );
}

/** Sends the browser on, and sets or removes a cookie. */
export function redirect(location: string, cookie?: string): Response {
  return new Response(null, {
    status: 303,
    headers: {
      ...ALWAYS,
      location,
      ...(cookie === undefined ? {} : { 'set-cookie': cookie }),
    },
  });
}

/** The address as JSON, for a page that sends its user there by itself. */
export function giveUrl(url: string, cookie: string): Response {
  return Response.json(
    { url },
    { headers: { ...ALWAYS, 'set-cookie': cookie } },
  );
}
