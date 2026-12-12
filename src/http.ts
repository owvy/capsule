import { fail, isObjectLike, makeHandler, type Ctx, type Handler } from './internal.js';

/** A status code, a list of codes, or a class such as `'5xx'`. */
export type StatusPattern = number | readonly number[] | `${1 | 2 | 3 | 4 | 5}xx`;

/**
 * Match HTTP errors by status. Works with `HttpStatusError` (see `assertOk`) and with any
 * error exposing `.status`, `.statusCode` or `.response.status` (axios, ky, ofetch, …).
 *
 * @example status(404, () => null)
 * @example status('5xx', (_e, { status }) => { throw new UpstreamDown(status) })
 */
export function status<R, A extends readonly unknown[] = readonly unknown[]>(
  pattern: StatusPattern,
  handler: (error: unknown, ctx: Ctx<A> & { readonly status: number }) => R,
): Handler<R, A> {
  const matches = toStatusMatcher(pattern);
  if (typeof handler !== 'function') fail('status() expects a handler function');
  return makeHandler(
    (error) => {
      const code = getStatus(error);
      return code !== undefined && matches(code);
    },
    (error: unknown, ctx: Ctx<A>) => handler(error, { ...ctx, status: getStatus(error) as number }),
  );
}

/**
 * Read an HTTP status from an error: `.status`, `.statusCode`, then `.response.status`.
 * Returns an integer in 100–599, or `undefined`.
 */
export function getStatus(error: unknown): number | undefined {
  if (!isObjectLike(error)) return undefined;
  const response = error['response'];
  const candidates = [
    error['status'],
    error['statusCode'],
    isObjectLike(response) ? response['status'] : undefined,
  ];
  return candidates.find(isStatusCode);
}

/** Thrown by `assertOk` when a `fetch` response is not ok. */
export class HttpStatusError extends Error {
  override readonly name = 'HttpStatusError' as const;
  readonly status: number;
  readonly response: Response;

  constructor(response: Response, options?: ErrorOptions) {
    super(`HTTP ${String(response.status)} ${response.statusText}`.trim(), options);
    this.status = response.status;
    this.response = response;
  }
}

/**
 * `fetch()` does not throw on 4xx/5xx. Call this to make it throw a `HttpStatusError`.
 * Returns the response unchanged when it is ok.
 *
 * @example const res = assertOk(await fetch(url));
 */
export function assertOk<T extends Response>(response: T): T {
  if (!response.ok) throw new HttpStatusError(response);
  return response;
}

// ---------------------------------------------------------------------------

function isStatusCode(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 100 && (value as number) <= 599;
}

function toStatusMatcher(pattern: unknown): (code: number) => boolean {
  if (typeof pattern === 'string' && /^[1-5]xx$/.test(pattern)) {
    const base = Number(pattern[0]) * 100;
    return (code) => code >= base && code < base + 100;
  }
  if (isStatusCode(pattern)) return (code) => code === pattern;
  if (Array.isArray(pattern) && pattern.length > 0 && pattern.every(isStatusCode)) {
    const codes = new Set<unknown>(pattern);
    return (code) => codes.has(code);
  }
  return fail(`status() got an invalid pattern: ${String(pattern)}`);
}
