/**
 * Shared internals. Not part of the public API surface; re-exported only as types.
 */
/**
 * Brand that marks handler objects. `Symbol.for` keeps handlers interoperable when the
 * ESM and CJS builds are both loaded in one process (dual-package hazard).
 */
declare const KIND: unique symbol;
/** Context passed to every handler: the exact arguments the wrapped function was called with. */
interface Ctx<A extends readonly unknown[] = readonly unknown[]> {
  readonly args: A;
}
/** Matcher-backed handler. Opaque; build with `on()`. */
interface Handler<R = unknown, A extends readonly unknown[] = readonly unknown[]> {
  readonly [KIND]: 'handler';
  /** @internal */
  readonly test: (error: unknown) => boolean;
  /** @internal `never` keeps any handler function assignable without using `any`. */
  readonly run: (error: never, ctx: Ctx<A>) => R;
}
/** Catch-all. At most one, and it must be last. Build with `otherwise()`. */
interface Fallback<R = unknown, A extends readonly unknown[] = readonly unknown[]> {
  readonly [KIND]: 'fallback';
  /** @internal */
  readonly run: (error: unknown, ctx: Ctx<A>) => R;
}
/** An ordered list of handlers, optionally ending with exactly one `otherwise()`. */
type Handlers<A extends readonly unknown[] = readonly unknown[]> = readonly Handler<unknown, A>[] | readonly [...Handler<unknown, A>[], Fallback<unknown, A>];
type Fn = (this: never, ...args: never) => unknown;
type P<F extends Fn> = Parameters<F>;
type IsAny<T> = 0 extends 1 & T ? true : false;
/** A `void` handler contributes `undefined`; an `any` handler contributes `unknown` (no `any` leaks). */
type Settle<R> = IsAny<R> extends true ? unknown : R extends void ? undefined : R;
/**
 * Per return-type member: a promise resolves to `value | fallbacks` (an async handler's promise is
 * flattened into it); a sync value gets `| fallbacks` as the handlers return them, so an async
 * handler on a sync function adds a `Promise`, which is what it returns at runtime.
 */
type Dist<T, R> = T extends PromiseLike<infer V> ? Promise<Awaited<V> | Settle<Awaited<R>>> : T | Settle<R>;
/** Result of a capsuled call. `any` → `unknown`; `never` (always throws) → just the fallbacks. */
type Result<T, R> = IsAny<T> extends true ? unknown : [T] extends [never] ? Settle<R> : Dist<T, R>;
type Out<H> = H extends {
  readonly run: (error: never, ctx: never) => infer R;
} ? R : never;
type Capsuled<F extends Fn, R> = (this: ThisParameterType<F>, ...args: Parameters<F>) => R;
type Any<R, A extends readonly unknown[]> = Handler<R, A> | Fallback<R, A>;
/**
 * Wrap `fn` with an ordered catch policy.
 *
 * - First matching handler wins; its return value becomes the call's result.
 * - Throw inside a handler to translate the error.
 * - Unmatched errors are rethrown unchanged.
 * - Async functions stay async; sync functions stay sync.
 * - Inline handlers get `ctx.args` typed as the function's parameters (up to 6 handlers).
 *
 * @example
 * const getUser = capsule(
 *   async (id: string) => db.users.get(id),
 *   on(NotFoundError, () => null),
 * );
 * // (id: string) => Promise<User | null>
 */
export declare function capsule<F extends Fn>(fn: F): Capsuled<F, Result<ReturnType<F>, never>>;
export declare function capsule<F extends Fn, R1>(fn: F, h1: Any<R1, P<F>>): Capsuled<F, Result<ReturnType<F>, R1>>;
export declare function capsule<F extends Fn, R1, R2>(fn: F, h1: Handler<R1, P<F>>, h2: Any<R2, P<F>>): Capsuled<F, Result<ReturnType<F>, R1 | R2>>;
export declare function capsule<F extends Fn, R1, R2, R3>(fn: F, h1: Handler<R1, P<F>>, h2: Handler<R2, P<F>>, h3: Any<R3, P<F>>): Capsuled<F, Result<ReturnType<F>, R1 | R2 | R3>>;
export declare function capsule<F extends Fn, R1, R2, R3, R4>(fn: F, h1: Handler<R1, P<F>>, h2: Handler<R2, P<F>>, h3: Handler<R3, P<F>>, h4: Any<R4, P<F>>): Capsuled<F, Result<ReturnType<F>, R1 | R2 | R3 | R4>>;
export declare function capsule<F extends Fn, R1, R2, R3, R4, R5>(fn: F, h1: Handler<R1, P<F>>, h2: Handler<R2, P<F>>, h3: Handler<R3, P<F>>, h4: Handler<R4, P<F>>, h5: Any<R5, P<F>>): Capsuled<F, Result<ReturnType<F>, R1 | R2 | R3 | R4 | R5>>;
export declare function capsule<F extends Fn, R1, R2, R3, R4, R5, R6>(fn: F, h1: Handler<R1, P<F>>, h2: Handler<R2, P<F>>, h3: Handler<R3, P<F>>, h4: Handler<R4, P<F>>, h5: Handler<R5, P<F>>, h6: Any<R6, P<F>>): Capsuled<F, Result<ReturnType<F>, R1 | R2 | R3 | R4 | R5 | R6>>;
/** Any number of handlers. Inline handlers here get `ctx.args: readonly unknown[]`. */
export declare function capsule<F extends Fn, const H extends Handlers<P<F>>>(fn: F, ...handlers: H): Capsuled<F, Result<ReturnType<F>, Out<H[number]>>>;
/** Thrown by `throwIfNotOk` when a `fetch` response is not ok. */
export declare class HttpStatusError extends Error {
  readonly name: "HttpStatusError";
  readonly status: number;
  readonly response: Response;
  constructor(response: Response, options?: ErrorOptions);
}
/**
 * `fetch()` does not throw on 4xx/5xx. Call this to make it throw a `HttpStatusError`
 * (which `on({ status })` matches). Returns the response unchanged when it is ok.
 *
 * @example const res = throwIfNotOk(await fetch(url));
 */
export declare function throwIfNotOk<T extends Response>(response: T): T;
/** HTTP status for the reserved `status` key: a code, a list of codes, or a class like `'5xx'`. */
type StatusPattern = number | readonly number[] | `${1 | 2 | 3 | 4 | 5}xx`;
type Class<I = unknown> = abstract new (...args: never) => I;
type Primitive = string | number | bigint | boolean | symbol | null | undefined;
type Classes = Class | readonly [Class, ...Class[]];
/** A nested shape for `cause`. Checked fully at wrap time; typed loosely so it can nest. */
interface CauseShape {
  readonly [key: PropertyKey]: Primitive | readonly number[] | CauseMatch;
}
/** What `cause` takes: what on() takes, one level down. */
type CauseMatch = Classes | CauseShape | readonly [Class | CauseShape, ...(Class | CauseShape)[]];
/**
 * What a handler may return: anything, since `{} | null | undefined` is `unknown` (a generic `T` or an
 * `unknown` result still fits). Because the constraint names primitive types (`null`, `undefined`),
 * TypeScript keeps a literal (`'offline'`, `404`, `false`) as written, without `as const`; objects
 * and arrays are inferred as usual (not readonly).
 */
type Value = NonNullable<unknown> | null | undefined | void;
/**
 * A shape: every key must be present on the error and equal (`Object.is`). `status` is HTTP-aware.
 * `cause` also takes what `on()` takes (classes or a shape), matched against `error.cause`.
 */
type ShapeOf<S> = { readonly [K in keyof S]: K extends 'status' ? StatusPattern : K extends 'cause' ? Primitive | CauseMatch : Primitive; };
/** Rejects functions (use a class or a shape) and empty shapes, an empty `cause` shape included. */
type ValidShape<S> = S extends object ? S extends ((...args: never) => unknown) | readonly unknown[] ? never : [keyof S] extends [never] ? never : 'cause' extends keyof S ? S['cause'] extends Primitive | Classes ? unknown : [keyof S['cause']] extends [never] ? never : unknown : unknown : never;
/** What a matched `cause` is known to be: the class instance, or the nested shape, at every depth. */
type MatchedCause<C> = C extends Class ? InstanceType<C> : C extends readonly (infer I)[] ? MatchedCause<I> : C extends object ? Matched<C> : C;
type Matched<S> = { readonly [K in Exclude<keyof S, 'status'>]: K extends 'cause' ? MatchedCause<S[K]> : S[K]; };
type StatusCtx<S> = 'status' extends keyof S ? {
  readonly status: number;
} : unknown;
/** A list item: a class, or a shape with the same rules as a single shape. */
type ItemOf<T> = T extends Class ? T : ShapeOf<T> & ValidShape<T>;
/** What a list item matches: the class instance, or the shape. */
type MatchedItem<T> = T extends Class ? InstanceType<T> : Matched<T>;
/** What to return when a handler matches: a value, or a function computing it. */
type Then<E, R, C> = R | ((error: E, ctx: C) => R);
/**
 * Handle errors that are an instance of a class (or any of several classes).
 * `then` is the fallback value, or a function `(error, ctx) => value` — throw inside it to translate.
 *
 * @example on(NotFoundError, null)
 * @example on([TimeoutError, NetworkError], () => cache.get())
 */
export declare function on<C extends Class, R extends Value, A extends readonly unknown[] = readonly unknown[]>(match: C, then: Then<InstanceType<C>, R, Ctx<A>>): Handler<R, A>;
export declare function on<const L extends readonly [Class, ...Class[]], R extends Value, A extends readonly unknown[] = readonly unknown[]>(match: L, then: Then<InstanceType<L[number]>, R, Ctx<A>>): Handler<R, A>;
/**
 * Handle errors that have these properties. Every key must be present and equal (`Object.is`).
 * `status` is HTTP-aware: it reads `status`, `statusCode` or `response.status` and accepts
 * `404`, `[404, 409]` or `'5xx'`; the matched code is in `ctx.status`.
 *
 * @example on({ status: 404 }, null)
 * @example on({ code: 'ECONNRESET' }, () => retry())
 * @example on({ status: '5xx' }, (_e, { status }) => { throw new UpstreamDown(status) })
 */
export declare function on<const S extends ShapeOf<S>, R extends Value, A extends readonly unknown[] = readonly unknown[]>(match: S & ValidShape<S>, then: Then<Matched<S>, R, Ctx<A> & StatusCtx<S>>): Handler<R, A>;
/**
 * Handle errors that match **any** item of a list: classes and shapes, mixed. Each shape follows
 * the rules above; `ctx.status` is only for a single status shape.
 *
 * @example on([TypeError, { name: 'TimeoutError' }], () => { throw new NoAnswer() })
 */
export declare function on<const L extends readonly [unknown, ...unknown[]], R extends Value, A extends readonly unknown[] = readonly unknown[]>(match: L & { readonly [I in keyof L]: ItemOf<L[I]>; }, then: Then<MatchedItem<L[number]>, R, Ctx<A>>): Handler<R, A>;
/**
 * Handle errors that are an instance of a class (or any of several classes) **and** have these
 * properties: both must hold. Same shape rules as above, `status` included.
 *
 * @example on(HostError, { status: 404 }, null) // a HostError with status 404, not any 404
 */
export declare function on<C extends Class, const S extends ShapeOf<S>, R extends Value, A extends readonly unknown[] = readonly unknown[]>(match: C, shape: S & ValidShape<S>, then: Then<InstanceType<C> & Matched<S>, R, Ctx<A> & StatusCtx<S>>): Handler<R, A>;
export declare function on<const L extends readonly [Class, ...Class[]], const S extends ShapeOf<S>, R extends Value, A extends readonly unknown[] = readonly unknown[]>(match: L, shape: S & ValidShape<S>, then: Then<InstanceType<L[number]> & Matched<S>, R, Ctx<A> & StatusCtx<S>>): Handler<R, A>;
/**
 * Catch-all for anything not matched by earlier handlers. Must be last, and takes a function.
 * Put custom checks here: return a value, or rethrow. Never receives `AbortError`, so
 * cancellation keeps propagating. A `TimeoutError` (a time limit ran out) is a failure and does arrive.
 *
 * @example otherwise((e) => { logger.error(e); throw e; })
 */
export declare function otherwise<R, A extends readonly unknown[] = readonly unknown[]>(then: (error: unknown, ctx: Ctx<A>) => R): Fallback<R, A>;
export type { Ctx, Fallback, Handler, Handlers, Result, StatusPattern, Then };