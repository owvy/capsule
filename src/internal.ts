/**
 * Shared internals. Not part of the public API surface; re-exported only as types.
 */

/**
 * Brand that marks handler objects. `Symbol.for` keeps handlers interoperable when the
 * ESM and CJS builds are both loaded in one process (dual-package hazard).
 */
export const KIND: unique symbol = Symbol.for('@gplopes/capsule/handler') as never;

/** Context passed to every handler: the exact arguments the wrapped function was called with. */
export interface Ctx<A extends readonly unknown[] = readonly unknown[]> {
  readonly args: A;
}

/** Matcher-backed handler. Opaque; build with `on()`, `when()` or `status()`. */
export interface Handler<R = unknown, A extends readonly unknown[] = readonly unknown[]> {
  readonly [KIND]: 'handler';
  /** @internal */
  readonly test: (error: unknown) => boolean;
  /** @internal `never` keeps any handler function assignable without using `any`. */
  readonly run: (error: never, ctx: Ctx<A>) => R;
}

/** Catch-all. At most one, and it must be last. Build with `otherwise()`. */
export interface Fallback<R = unknown, A extends readonly unknown[] = readonly unknown[]> {
  readonly [KIND]: 'fallback';
  /** @internal */
  readonly run: (error: unknown, ctx: Ctx<A>) => R;
}

export const makeHandler = <R, A extends readonly unknown[]>(
  test: (error: unknown) => boolean,
  run: (error: never, ctx: Ctx<A>) => R,
): Handler<R, A> => ({ [KIND]: 'handler', test, run });

export const isObjectLike = (value: unknown): value is Record<PropertyKey, unknown> =>
  (typeof value === 'object' && value !== null) || typeof value === 'function';

export const fail = (message: string): never => {
  throw new TypeError(`capsule: ${message}`);
};
