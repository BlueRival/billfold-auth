import { format, inspect, isDeepStrictEqual } from 'node:util';

/** One fault. `path` says which rule was broken. */
export interface Issue {
  readonly path: string;
  readonly message: string;
}

/** One rule of an interface, and what is wrong with how it was kept. */
export type Check<T> = (subject: T) => Promise<readonly string[]>;

const LONGEST = 300;

/** Nothing when the two are the same, and otherwise what differs. */
export function same<T>(
  what: string,
  given: T,
  expected: T,
): readonly string[] {
  if (isDeepStrictEqual(given, expected)) {
    return [];
  }
  const show = (value: T): string =>
    inspect(value, { maxStringLength: LONGEST }).slice(0, LONGEST);
  return [`${what}: expected ${show(expected)}, and got ${show(given)}.`];
}

/** Runs one check after the other. What a check throws is a fault too. */
export async function runChecks<T>(
  checks: Readonly<Record<string, Check<T>>>,
  open: () => Promise<T>,
): Promise<readonly Issue[]> {
  const issues: Issue[] = [];
  for (const [path, check] of Object.entries(checks)) {
    try {
      const found = await check(await open());
      issues.push(...found.map(message => ({ path, message })));
    } catch (error) {
      issues.push({ path, message: format('It threw: %s', error) });
    }
  }
  return issues;
}
