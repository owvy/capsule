import { type Ctx, fail, type Handler, isObjectLike, makeHandler } from './internal.js';
import { getStatus, type StatusPattern, toStatusMatcher } from './status.js';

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
// eslint-disable-next-line @typescript-eslint/no-invalid-void-type, @typescript-eslint/no-generated-empty-object-type -- `{}` here is on purpose (see above); a handler that returns nothing is fine
type Value = NonNullable<unknown> | null | undefined | void;

/**
 * A shape: every key must be present on the error and equal (`Object.is`). `status` is HTTP-aware.
 * `cause` also takes what `on()` takes (classes or a shape), matched against `error.cause`.
 */
type ShapeOf<S> = {
	readonly [K in keyof S]: K extends 'status' ? StatusPattern : K extends 'cause' ? Primitive | CauseMatch : Primitive;
};
/** Rejects functions (use a class or a shape) and empty shapes, an empty `cause` shape included. */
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
/** What a matched `cause` is known to be: the class instance, or the nested shape, at every depth. */
type MatchedCause<C> = C extends Class
	? InstanceType<C>
	: C extends readonly (infer I)[]
		? MatchedCause<I>
		: C extends object
			? Matched<C>
			: C;
type Matched<S> = { readonly [K in Exclude<keyof S, 'status'>]: K extends 'cause' ? MatchedCause<S[K]> : S[K] };
type StatusCtx<S> = 'status' extends keyof S ? { readonly status: number } : unknown;
/** A list item: a class, or a shape with the same rules as a single shape. */
type ItemOf<T> = T extends Class ? T : ShapeOf<T> & ValidShape<T>;
/** What a list item matches: the class instance, or the shape. */
type MatchedItem<T> = T extends Class ? InstanceType<T> : Matched<T>;

/** What to return when a handler matches: a value, or a function computing it. */
export type Then<E, R, C> = R | ((error: E, ctx: C) => R);

/**
 * Handle errors that are an instance of a class (or any of several classes).
 * `then` is the fallback value, or a function `(error, ctx) => value` — throw inside it to translate.
 *
 * @example on(NotFoundError, null)
 * @example on([TimeoutError, NetworkError], () => cache.get())
 */
export function on<C extends Class, R extends Value, A extends readonly unknown[] = readonly unknown[]>(
	match: C,
	then: Then<InstanceType<C>, R, Ctx<A>>,
): Handler<R, A>;
export function on<
	const L extends readonly [Class, ...Class[]],
	R extends Value,
	A extends readonly unknown[] = readonly unknown[],
>(match: L, then: Then<InstanceType<L[number]>, R, Ctx<A>>): Handler<R, A>;
/**
 * Handle errors that have these properties. Every key must be present and equal (`Object.is`).
 * `status` is HTTP-aware: it reads `status`, `statusCode` or `response.status` and accepts
 * `404`, `[404, 409]` or `'5xx'`; the matched code is in `ctx.status`.
 *
 * @example on({ status: 404 }, null)
 * @example on({ code: 'ECONNRESET' }, () => retry())
 * @example on({ status: '5xx' }, (_e, { status }) => { throw new UpstreamDown(status) })
 */
export function on<const S extends ShapeOf<S>, R extends Value, A extends readonly unknown[] = readonly unknown[]>(
	match: S & ValidShape<S>,
	then: Then<Matched<S>, R, Ctx<A> & StatusCtx<S>>,
): Handler<R, A>;
/**
 * Handle errors that match **any** item of a list: classes and shapes, mixed. Each shape follows
 * the rules above; `ctx.status` is only for a single status shape.
 *
 * @example on([TypeError, { name: 'TimeoutError' }], () => { throw new NoAnswer() })
 */
export function on<
	const L extends readonly [unknown, ...unknown[]],
	R extends Value,
	A extends readonly unknown[] = readonly unknown[],
>(match: L & { readonly [I in keyof L]: ItemOf<L[I]> }, then: Then<MatchedItem<L[number]>, R, Ctx<A>>): Handler<R, A>;
/**
 * Handle errors that are an instance of a class (or any of several classes) **and** have these
 * properties: both must hold. Same shape rules as above, `status` included.
 *
 * @example on(HostError, { status: 404 }, null) // a HostError with status 404, not any 404
 */
export function on<
	C extends Class,
	const S extends ShapeOf<S>,
	R extends Value,
	A extends readonly unknown[] = readonly unknown[],
>(
	match: C,
	shape: S & ValidShape<S>,
	then: Then<InstanceType<C> & Matched<S>, R, Ctx<A> & StatusCtx<S>>,
): Handler<R, A>;
export function on<
	const L extends readonly [Class, ...Class[]],
	const S extends ShapeOf<S>,
	R extends Value,
	A extends readonly unknown[] = readonly unknown[],
>(
	match: L,
	shape: S & ValidShape<S>,
	then: Then<InstanceType<L[number]> & Matched<S>, R, Ctx<A> & StatusCtx<S>>,
): Handler<R, A>;
export function on(match: unknown, ...rest: readonly unknown[]): Handler {
	if (rest.length === 0) {
		// on(NotFound) would quietly return undefined for every NotFound.
		fail('on() needs what to return: on(match, then)');
	}
	const then = rest.at(-1);
	const shapes = rest.slice(0, -1);
	if (shapes.length > (isClasses(match) ? 1 : 0) || shapes.some((shape) => isClass(shape) || Array.isArray(shape))) {
		fail(MATCH_HELP);
	}
	const tests = [match, ...shapes].map(toTest);
	const test = (error: unknown): boolean => tests.every((t) => t.test(error));
	const httpStatus = tests.some((t) => t.httpStatus);
	const run = (error: never, ctx: Ctx): unknown =>
		typeof then === 'function'
			? (Reflect.apply(then, undefined, [error, httpStatus ? { ...ctx, status: getStatus(error) } : ctx]) as unknown)
			: then;
	return makeHandler(test, run);
}

const MATCH_HELP = 'on() takes classes, shapes, or a class and a shape; put custom checks in otherwise()';

const isClass = (value: unknown): value is Class =>
	typeof value === 'function' && isObjectLike((value as { prototype?: unknown }).prototype);

/** For the class-and-shape form; an empty list is refused by toTest. */
const isClasses = (match: unknown): match is Class | readonly Class[] =>
	isClass(match) || (Array.isArray(match) && match.every(isClass));

function toTest(match: unknown): { test: (error: unknown) => boolean; httpStatus: boolean } {
	if (isClass(match)) {
		return { test: (error) => error instanceof match, httpStatus: false };
	}
	if (Array.isArray(match) && match.length > 0 && !match.some(Array.isArray)) {
		// Any of: classes and shapes mixed, each checked like a single one.
		const tests = match.map(toTest);
		return { test: (error) => tests.some((t) => t.test(error)), httpStatus: false };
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
				// Stryker disable next-line ConditionalExpression: no status pattern matches undefined; the check is for the types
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
