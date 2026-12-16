import { type Ctx, fail, type Fallback, type Handler, isObjectLike, KIND, makeHandler } from './internal.js';

/** An ordered list of handlers, optionally ending with exactly one `otherwise()`. */
export type Handlers<A extends readonly unknown[] = readonly unknown[]> =
	readonly Handler<unknown, A>[] | readonly [...Handler<unknown, A>[], Fallback<unknown, A>];

type Fn = (this: never, ...args: never) => unknown;
type P<F extends Fn> = Parameters<F>;
type IsAny<T> = 0 extends 1 & T ? true : false;
/** A `void` handler contributes `undefined`; an `any` handler contributes `unknown` (no `any` leaks). */
type Settle<R> =
	// eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- detecting void handlers is the point
	IsAny<R> extends true ? unknown : R extends void ? undefined : R;
/**
 * Per return-type member: a promise resolves to `value | fallbacks` (an async handler's promise is
 * flattened into it); a sync value gets `| fallbacks` as the handlers return them, so an async
 * handler on a sync function adds a `Promise`, which is what it returns at runtime.
 */
type Dist<T, R> = T extends PromiseLike<infer V> ? Promise<Awaited<V> | Settle<Awaited<R>>> : T | Settle<R>;
/** Result of a capsuled call. `any` → `unknown`; `never` (always throws) → just the fallbacks. */
export type Result<T, R> = IsAny<T> extends true ? unknown : [T] extends [never] ? Settle<R> : Dist<T, R>;
type Out<H> = H extends { readonly run: (error: never, ctx: never) => infer R } ? R : never;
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
export function capsule<F extends Fn>(fn: F): Capsuled<F, Result<ReturnType<F>, never>>;
export function capsule<F extends Fn, R1>(fn: F, h1: Any<R1, P<F>>): Capsuled<F, Result<ReturnType<F>, R1>>;
export function capsule<F extends Fn, R1, R2>(
	fn: F,
	h1: Handler<R1, P<F>>,
	h2: Any<R2, P<F>>,
): Capsuled<F, Result<ReturnType<F>, R1 | R2>>;
export function capsule<F extends Fn, R1, R2, R3>(
	fn: F,
	h1: Handler<R1, P<F>>,
	h2: Handler<R2, P<F>>,
	h3: Any<R3, P<F>>,
): Capsuled<F, Result<ReturnType<F>, R1 | R2 | R3>>;
export function capsule<F extends Fn, R1, R2, R3, R4>(
	fn: F,
	h1: Handler<R1, P<F>>,
	h2: Handler<R2, P<F>>,
	h3: Handler<R3, P<F>>,
	h4: Any<R4, P<F>>,
): Capsuled<F, Result<ReturnType<F>, R1 | R2 | R3 | R4>>;
export function capsule<F extends Fn, R1, R2, R3, R4, R5>(
	fn: F,
	h1: Handler<R1, P<F>>,
	h2: Handler<R2, P<F>>,
	h3: Handler<R3, P<F>>,
	h4: Handler<R4, P<F>>,
	h5: Any<R5, P<F>>,
): Capsuled<F, Result<ReturnType<F>, R1 | R2 | R3 | R4 | R5>>;
export function capsule<F extends Fn, R1, R2, R3, R4, R5, R6>(
	fn: F,
	h1: Handler<R1, P<F>>,
	h2: Handler<R2, P<F>>,
	h3: Handler<R3, P<F>>,
	h4: Handler<R4, P<F>>,
	h5: Handler<R5, P<F>>,
	h6: Any<R6, P<F>>,
): Capsuled<F, Result<ReturnType<F>, R1 | R2 | R3 | R4 | R5 | R6>>;
/** Any number of handlers. Inline handlers here get `ctx.args: readonly unknown[]`. */
export function capsule<F extends Fn, const H extends Handlers<P<F>>>(
	fn: F,
	...handlers: H
): Capsuled<F, Result<ReturnType<F>, Out<H[number]>>>;
export function capsule(
	fn: (...args: readonly unknown[]) => unknown,
	...handlers: readonly unknown[]
): (...args: readonly unknown[]) => unknown {
	if (typeof fn !== 'function') {
		fail('first argument must be a function');
	}

	let fallback: Fallback | undefined;
	const matchers: Handler[] = [];
	for (const [index, handler] of handlers.entries()) {
		if (isHandler(handler)) {
			matchers.push(handler);
		} else if (isFallback(handler)) {
			if (index !== handlers.length - 1) {
				fail('otherwise() must be the last handler');
			}
			fallback = handler;
		} else {
			fail(`handler #${String(index)} is not built with on() or otherwise()`);
		}
	}

	const settle = (error: unknown, args: readonly unknown[]): unknown => {
		const ctx: Ctx = { args };
		for (const matcher of matchers) {
			if (safely(matcher.test, error)) {
				// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- run takes `never` so any handler type is assignable; test() just matched this error
				return matcher.run(error as never, ctx);
			}
		}
		if (fallback && !safely(isCancellation, error)) {
			return fallback.run(error, ctx);
		}
		throw error;
	};

	const wrapped = function (this: unknown, ...args: unknown[]): unknown {
		let result: unknown;
		try {
			result = fn.apply(this, args);
		} catch (error) {
			return settle(error, args);
		}
		// Sync stays sync: only a returned thenable makes the result a promise (invariant 5).
		return isThenable(result)
			? // eslint-disable-next-line unicorn/prefer-await -- an async function would make every call async
				Promise.resolve(result).then(undefined, (error: unknown) => settle(error, args))
			: result;
	};

	Object.defineProperties(wrapped, {
		name: { value: fn.name, configurable: true },
		length: { value: fn.length, configurable: true },
	});
	return wrapped;
}

type Class<I = unknown> = abstract new (...args: never) => I;
type Primitive = string | number | bigint | boolean | symbol | null | undefined;

/** HTTP status for the reserved `status` key: a code, a list of codes, or a class like `'5xx'`. */
export type StatusPattern = number | readonly number[] | `${1 | 2 | 3 | 4 | 5}xx`;

type Classes = Class | readonly [Class, ...Class[]];
/** A nested shape for `cause`. Checked fully at wrap time; typed loosely so it can nest. */
interface CauseShape {
	readonly [key: PropertyKey]: Primitive | readonly number[] | Classes | CauseShape;
}

/**
 * A shape: every key must be present on the error and equal (`Object.is`). `status` is HTTP-aware.
 * `cause` also takes what `on()` takes (classes or a shape), matched against `error.cause`.
 */
type ShapeOf<S> = {
	readonly [K in keyof S]: K extends 'status'
		? StatusPattern
		: K extends 'cause'
			? Primitive | Classes | CauseShape
			: Primitive;
};
/** Rejects functions (use a class or a shape) and empty shapes, a nested `cause` shape included. */
type ValidShape<S> = S extends object
	? S extends ((...args: never) => unknown) | readonly unknown[]
		? never
		: [keyof S] extends [never]
			? never
			: 'cause' extends keyof S
				? S['cause'] extends Primitive | Classes
					? unknown
					: [keyof S['cause']] extends [never]
						? never
						: unknown
				: unknown
	: never;
/** What a matched `cause` is known to be: the class instance, or the nested shape (one level typed). */
type MatchedCause<C> = C extends Class
	? InstanceType<C>
	: C extends readonly Class[]
		? InstanceType<C[number]>
		: C extends object
			? { readonly [K in Exclude<keyof C, 'status'>]: C[K] }
			: C;
type Matched<S> = { readonly [K in Exclude<keyof S, 'status'>]: K extends 'cause' ? MatchedCause<S[K]> : S[K] };
type StatusCtx<S> = 'status' extends keyof S ? { readonly status: number } : unknown;

/** What to return when a handler matches: a value, or a function computing it. */
export type Then<E, R, C> = R | ((error: E, ctx: C) => R);

/**
 * Handle errors that are an instance of a class (or any of several classes).
 * `then` is the fallback value, or a function `(error, ctx) => value` — throw inside it to translate.
 *
 * @example on(NotFoundError, null)
 * @example on([TimeoutError, NetworkError], () => cache.get())
 */
export function on<C extends Class, R, A extends readonly unknown[] = readonly unknown[]>(
	match: C,
	then: Then<InstanceType<C>, R, Ctx<A>>,
): Handler<R, A>;
export function on<const L extends readonly [Class, ...Class[]], R, A extends readonly unknown[] = readonly unknown[]>(
	match: L,
	then: Then<InstanceType<L[number]>, R, Ctx<A>>,
): Handler<R, A>;
/**
 * Handle errors that have these properties. Every key must be present and equal (`Object.is`).
 * `status` is HTTP-aware: it reads `status`, `statusCode` or `response.status` and accepts
 * `404`, `[404, 409]` or `'5xx'`; the matched code is in `ctx.status`.
 *
 * @example on({ status: 404 }, null)
 * @example on({ code: 'ECONNRESET' }, () => retry())
 * @example on({ status: '5xx' }, (_e, { status }) => { throw new UpstreamDown(status) })
 */
export function on<const S extends ShapeOf<S>, R, A extends readonly unknown[] = readonly unknown[]>(
	match: S & ValidShape<S>,
	then: Then<Matched<S>, R, Ctx<A> & StatusCtx<S>>,
): Handler<R, A>;
/**
 * Handle errors that are an instance of a class (or any of several classes) **and** have these
 * properties: both must hold. Same shape rules as above, `status` included.
 *
 * @example on(HostError, { status: 404 }, null) // a HostError with status 404, not any 404
 */
export function on<C extends Class, const S extends ShapeOf<S>, R, A extends readonly unknown[] = readonly unknown[]>(
	match: C,
	shape: S & ValidShape<S>,
	then: Then<InstanceType<C> & Matched<S>, R, Ctx<A> & StatusCtx<S>>,
): Handler<R, A>;
export function on<
	const L extends readonly [Class, ...Class[]],
	const S extends ShapeOf<S>,
	R,
	A extends readonly unknown[] = readonly unknown[],
>(
	match: L,
	shape: S & ValidShape<S>,
	then: Then<InstanceType<L[number]> & Matched<S>, R, Ctx<A> & StatusCtx<S>>,
): Handler<R, A>;
export function on(match: unknown, ...rest: unknown[]): Handler {
	if (rest.length === 0) {
		// on(NotFound) would quietly return undefined for every NotFound.
		fail('on() needs what to return: on(match, then)');
	}
	const then = rest.pop();
	if (rest.length > (isClasses(match) ? 1 : 0) || rest.some(isClasses)) {
		fail(MATCH_HELP);
	}
	const tests = [match, ...rest].map(toTest);
	const test = (error: unknown): boolean => tests.every((t) => t.test(error));
	const httpStatus = tests.some((t) => t.httpStatus);
	const run = (error: never, ctx: Ctx): unknown => {
		if (typeof then !== 'function') {
			return then;
		}
		const result: unknown = Reflect.apply(then, undefined, [
			error,
			httpStatus ? { ...ctx, status: getStatus(error) } : ctx,
		]);
		return result;
	};
	return makeHandler(test, run);
}

/**
 * Catch-all for anything not matched by earlier handlers. Must be last, and takes a function.
 * Put custom checks here: return a value, or rethrow. Never receives `AbortError`, so
 * cancellation keeps propagating. A `TimeoutError` (a time limit ran out) is a failure and does arrive.
 *
 * @example otherwise((e) => { logger.error(e); throw e; })
 */
export function otherwise<R, A extends readonly unknown[] = readonly unknown[]>(
	then: (error: unknown, ctx: Ctx<A>) => R,
): Fallback<R, A> {
	if (typeof then !== 'function') {
		fail('otherwise() takes a function — rethrow or return a value');
	}
	return { [KIND]: 'fallback', run: then };
}

/** Thrown by `throwIfNotOk` when a `fetch` response is not ok. */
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
 * `fetch()` does not throw on 4xx/5xx. Call this to make it throw a `HttpStatusError`
 * (which `on({ status })` matches). Returns the response unchanged when it is ok.
 *
 * @example const res = throwIfNotOk(await fetch(url));
 */
export function throwIfNotOk<T extends Response>(response: T): T {
	if (!response.ok) {
		throw new HttpStatusError(response);
	}
	return response;
}

// ---------------------------------------------------------------------------

function isHandler(value: unknown): value is Handler {
	return isObjectLike(value) && value[KIND] === 'handler';
}

function isFallback(value: unknown): value is Fallback {
	return isObjectLike(value) && value[KIND] === 'fallback';
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
	return isObjectLike(value) && typeof value['then'] === 'function';
}

/** Cancellation that `otherwise` must never swallow. A `TimeoutError` is a failure, not a cancellation. */
function isCancellation(error: unknown): boolean {
	return isObjectLike(error) && error['name'] === 'AbortError';
}

/** A matcher that throws (getter, Proxy) counts as "no match". */
function safely(test: (error: unknown) => boolean, error: unknown): boolean {
	try {
		return test(error);
	} catch {
		return false;
	}
}

const MATCH_HELP = 'on() takes classes, a shape, or both; put custom checks in otherwise()';

function isClass(value: unknown): value is Class {
	return typeof value === 'function' && isObjectLike((value as { prototype?: unknown }).prototype);
}

const isClasses = (match: unknown): match is Class | readonly Class[] =>
	isClass(match) || (Array.isArray(match) && match.length > 0 && match.every(isClass));

function toTest(match: unknown): { test: (error: unknown) => boolean; httpStatus: boolean } {
	if (isClasses(match)) {
		const classes: readonly Class[] = Array.isArray(match) ? match : [match];
		return { test: (error) => classes.some((c) => error instanceof c), httpStatus: false };
	}
	if (typeof match === 'function' || Array.isArray(match) || !isObjectLike(match)) {
		return fail(MATCH_HELP);
	}
	const keys = Reflect.ownKeys(match);
	if (keys.length === 0) {
		fail('on() shape must have at least one key');
	}
	const checks = keys.map((key): ((error: Record<PropertyKey, unknown>) => boolean) => {
		const expected = match[key];
		if (key === 'status') {
			const matches = toStatusMatcher(expected);
			return (error) => {
				const code = getStatus(error);
				return code !== undefined && matches(code);
			};
		}
		if (key === 'cause' && isObjectLike(expected)) {
			// What on() takes, one level down: classes or a shape, checked here at wrap time.
			const inner = toTest(expected).test;
			return (error) => inner(error['cause']);
		}
		if (isObjectLike(expected)) {
			fail(`on() shape values must be primitives (key: ${String(key)})`);
		}
		// Reflect.has, not Object.hasOwn: error classes often define `code` or `name` on the prototype.
		return (error) => Reflect.has(error, key) && Object.is(error[key], expected);
	});
	return {
		test: (error) => isObjectLike(error) && checks.every((check) => check(error)),
		httpStatus: keys.includes('status'),
	};
}

/** HTTP status from `.status`, `.statusCode` or `.response.status`; integer 100–599 or undefined. */
function getStatus(error: Record<PropertyKey, unknown>): number | undefined {
	const response = error['response'];
	return [error['status'], error['statusCode'], isObjectLike(response) ? response['status'] : undefined].find(
		isStatusCode,
	);
}

function isStatusCode(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 100 && value <= 599;
}

function toStatusMatcher(pattern: unknown): (code: number) => boolean {
	if (typeof pattern === 'string' && /^[1-5]xx$/.test(pattern)) {
		const base = Number(pattern[0]) * 100;
		return (code) => code >= base && code < base + 100;
	}
	if (isStatusCode(pattern)) {
		return (code) => code === pattern;
	}
	if (Array.isArray(pattern) && pattern.length > 0 && pattern.every(isStatusCode)) {
		const codes = new Set<unknown>(pattern);
		return (code) => codes.has(code);
	}
	return fail(`on() got an invalid status: ${String(pattern)} (use 404, [404, 409] or '5xx')`);
}

export { type Ctx, type Fallback, type Handler } from './internal.js';
