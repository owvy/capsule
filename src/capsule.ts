import { type Ctx, fail, type Fallback, type Handler, isObjectLike, KIND } from './internal.js';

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

	const last = handlers.at(-1);
	const fallback = isFallback(last) ? last : undefined;
	const matchers: readonly Handler[] = (fallback ? handlers.slice(0, -1) : handlers).map((handler, index) =>
		isHandler(handler) ? handler : fail(misplaced(handler, index)),
	);

	const settle = (error: unknown, args: readonly unknown[]): unknown => {
		const ctx: Ctx = { args };
		const matcher = matchers.find((candidate) => safely(candidate.test, error));
		if (matcher) {
			// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- run takes `never` so any handler type is assignable; test() just matched this error
			return matcher.run(error as never, ctx);
		}
		if (fallback && !safely(isCancellation, error)) {
			return fallback.run(error, ctx);
		}
		throw error;
	};

	const wrapped = function (this: unknown, ...args: unknown[]): unknown {
		// eslint-disable-next-line functional/no-let -- assigned in the try so that only fn's own throw is settled here
		let result: unknown;
		try {
			// eslint-disable-next-line functional/no-this-expressions -- capsule forwards the caller's `this` to fn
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

	// eslint-disable-next-line functional/immutable-data -- names the function we just made after fn
	return Object.defineProperties(wrapped, {
		name: { value: fn.name, configurable: true },
		length: { value: fn.length, configurable: true },
	});
}

const misplaced = (handler: unknown, index: number): string =>
	isFallback(handler)
		? 'otherwise() must be the last handler'
		: `handler #${String(index)} is not built with on() or otherwise()`;

const isHandler = (value: unknown): value is Handler => isObjectLike(value) && value[KIND] === 'handler';

const isFallback = (value: unknown): value is Fallback => isObjectLike(value) && value[KIND] === 'fallback';

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
	isObjectLike(value) && typeof value['then'] === 'function';

/** Cancellation that `otherwise` must never swallow. A `TimeoutError` is a failure, not a cancellation. */
const isCancellation = (error: unknown): boolean => isObjectLike(error) && error['name'] === 'AbortError';

/** A matcher that throws (getter, Proxy) counts as "no match". */
// Stryker disable BlockStatement: an empty catch returns undefined, which is also "no match"
const safely = (test: (error: unknown) => boolean, error: unknown): boolean => {
	try {
		return test(error);
	} catch {
		return false;
	}
};
// Stryker restore BlockStatement
