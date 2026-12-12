import {
  KIND,
  fail,
  isObjectLike,
  makeHandler,
  type Ctx,
  type Fallback,
  type Handler,
} from './internal.js';

export type { Ctx, Fallback, Handler };

/** An ordered list of handlers, optionally ending with exactly one `otherwise()`. */
export type Handlers<A extends readonly unknown[] = readonly unknown[]> =
  readonly Handler<unknown, A>[] | readonly [...Handler<unknown, A>[], Fallback<unknown, A>];

type Fn = (this: never, ...args: never) => unknown;
/**
 * Promise-returning functions resolve to `original | fallbacks`; everything else returns it
 * directly. Not distributive on purpose: generic functions (return type `unknown`) stay sync.
 */
type Result<T, R> = [T] extends [PromiseLike<infer V>]
  ? Promise<Awaited<V> | Settle<Awaited<R>>>
  : T | Settle<R>;
type Out<H> = H extends { readonly run: (error: never, ctx: never) => infer R } ? R : never;
/** A `void` handler (`(e) => log(e)`) contributes `undefined`, not `void`. */
// eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- detecting void handlers is the point
type Settle<R> = R extends void ? undefined : R;
type Capsuled<F extends Fn, R> = (this: ThisParameterType<F>, ...args: Parameters<F>) => R;

/**
 * Wrap `fn` with an ordered catch policy.
 *
 * - First matching handler wins; its return value becomes the call's result.
 * - Throw inside a handler to translate the error.
 * - Unmatched errors are rethrown unchanged.
 * - Async functions stay async; sync functions stay sync.
 *
 * @example
 * const getUser = capsule(
 *   async (id: string) => db.users.get(id),
 *   on(NotFoundError, () => null),
 * );
 * // (id: string) => Promise<User | null>
 */
export function capsule<F extends Fn, const H extends Handlers<Parameters<F>>>(
  fn: F,
  ...handlers: H
): Capsuled<F, Result<ReturnType<F>, Out<H[number]>>>;
export function capsule(
  fn: (...args: readonly unknown[]) => unknown,
  ...handlers: readonly (Handler | Fallback)[]
): (...args: readonly unknown[]) => unknown {
  if (typeof fn !== 'function') fail('first argument must be a function');

  let fallback: Fallback | undefined;
  const matchers: Handler[] = [];
  handlers.forEach((handler, index) => {
    const kind = isObjectLike(handler) ? handler[KIND] : undefined;
    if (kind === 'handler') {
      matchers.push(handler as Handler);
    } else if (kind === 'fallback') {
      if (index !== handlers.length - 1) fail('otherwise() must be the last handler');
      fallback = handler as Fallback;
    } else {
      fail(`handler #${String(index)} is not built with on(), when(), otherwise() or status()`);
    }
  });

  const settle = (error: unknown, args: readonly unknown[]): unknown => {
    const ctx: Ctx = { args };
    for (const matcher of matchers) {
      if (matcher.test(error)) return matcher.run(error as never, ctx);
    }
    if (fallback && !isAbortError(error)) return fallback.run(error, ctx);
    throw error;
  };

  const wrapped = function (this: unknown, ...args: unknown[]): unknown {
    let result: unknown;
    try {
      result = fn.apply(this, args);
    } catch (error) {
      return settle(error, args);
    }
    return isThenable(result)
      ? Promise.resolve(result).then(undefined, (error: unknown) => settle(error, args))
      : result;
  };

  Object.defineProperties(wrapped, {
    name: { value: fn.name, configurable: true },
    length: { value: fn.length, configurable: true },
  });
  return wrapped;
}

type Class<I = unknown> = abstract new (...args: never) => I;
type Where<I> = { readonly [K in keyof I]?: I[K] } | ((error: I) => boolean);
type Narrow<I, W> = W extends (error: I) => boolean ? I : I & W;

/**
 * Match by class (`instanceof`), one class or any of several.
 *
 * @example on(NotFoundError, () => null)
 * @example on([TimeoutError, NetworkError], (e) => cached())
 */
export function on<C extends Class, R, A extends readonly unknown[] = readonly unknown[]>(
  cls: C | readonly C[],
  handler: (error: InstanceType<C>, ctx: Ctx<A>) => R,
): Handler<R, A>;
/**
 * Match by class plus typed properties (all keys, `Object.is`) or a refinement predicate.
 *
 * @example on(HttpError, { status: 404 }, () => null)
 * @example on(HttpError, (e) => e.status >= 500, () => retryLater())
 */
export function on<
  C extends Class,
  const W extends Where<InstanceType<C>>,
  R,
  A extends readonly unknown[] = readonly unknown[],
>(cls: C, where: W, handler: (error: Narrow<InstanceType<C>, W>, ctx: Ctx<A>) => R): Handler<R, A>;
export function on(
  cls: Class | readonly Class[],
  whereOrHandler: object,
  maybeHandler?: (error: never, ctx: Ctx) => unknown,
): Handler {
  const classes: readonly unknown[] = Array.isArray(cls) ? cls : [cls];
  if (classes.length === 0 || !classes.every((c) => typeof c === 'function')) {
    fail('on() expects a class or a non-empty array of classes');
  }
  const ctors = classes as readonly Class[];
  const isInstance = (error: unknown): boolean => ctors.some((c) => error instanceof c);

  if (maybeHandler === undefined) {
    return makeHandler(
      isInstance,
      assertFn(whereOrHandler as (error: never, ctx: Ctx) => unknown, 'on()'),
    );
  }
  const refine = toMatcher(whereOrHandler, 'on()');
  return makeHandler((error) => isInstance(error) && refine(error), assertFn(maybeHandler, 'on()'));
}

type Primitive = string | number | bigint | boolean | symbol | null | undefined;
type Shape = Readonly<Record<string, Primitive>>;

/**
 * Match errors that have no usable class: by type guard, predicate, or property shape.
 *
 * @example when({ code: 'ECONNRESET' }, () => retry())
 * @example when((e) => e instanceof Error && e.message.includes('quota'), () => null)
 */
export function when<T, R, A extends readonly unknown[] = readonly unknown[]>(
  guard: (error: unknown) => error is T,
  handler: (error: T, ctx: Ctx<A>) => R,
): Handler<R, A>;
export function when<R, A extends readonly unknown[] = readonly unknown[]>(
  predicate: (error: unknown) => boolean,
  handler: (error: unknown, ctx: Ctx<A>) => R,
): Handler<R, A>;
export function when<const S extends Shape, R, A extends readonly unknown[] = readonly unknown[]>(
  shape: S,
  handler: (error: Readonly<S>, ctx: Ctx<A>) => R,
): Handler<R, A>;
export function when(matcher: object, handler: (error: never, ctx: Ctx) => unknown): Handler {
  return makeHandler(toMatcher(matcher, 'when()'), assertFn(handler, 'when()'));
}

/**
 * Catch-all for anything not matched by earlier handlers. Must be last.
 * Never receives `AbortError`, so cancellation keeps propagating.
 *
 * Use it to log + rethrow, or at a top-level boundary. Do not use it to silence errors.
 */
export function otherwise<R, A extends readonly unknown[] = readonly unknown[]>(
  handler: (error: unknown, ctx: Ctx<A>) => R,
): Fallback<R, A> {
  return { [KIND]: 'fallback', run: assertFn(handler, 'otherwise()') };
}

// ---------------------------------------------------------------------------

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return isObjectLike(value) && typeof value['then'] === 'function';
}

function isAbortError(error: unknown): boolean {
  return isObjectLike(error) && error['name'] === 'AbortError';
}

function assertFn<T>(value: T, where: string): T {
  if (typeof value !== 'function') fail(`${where} expects a handler function`);
  return value;
}

function toMatcher(matcher: unknown, where: string): (error: unknown) => boolean {
  if (typeof matcher === 'function') {
    const predicate = matcher as (error: unknown) => unknown;
    return (error) => predicate(error) === true;
  }
  if (!isObjectLike(matcher)) return fail(`${where} expects a shape object or a predicate`);
  const keys = Object.keys(matcher);
  if (keys.length === 0) fail(`${where} shape must have at least one key`);
  return (error) => isObjectLike(error) && keys.every((key) => Object.is(error[key], matcher[key]));
}
