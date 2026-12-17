// The type contract, checked against the built package (dist) on every supported TypeScript
// (5.4, 5.9 and 7 in CI). These are the inference rules users rely on: if one breaks, this file
// stops compiling. Add a line here for every type behaviour you add or change.
import { capsule, type Ctx, type HttpStatusError, on, otherwise } from '@owvy/capsule';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Extends<A, B> = [A] extends [B] ? true : false;
const expect = <T extends true>(): T | undefined => undefined;
type Returns<F> = F extends (...args: never) => infer R ? R : never;

class NotFound extends Error {
	readonly kind = 'not-found' as const;
}
class Timeout extends Error {}
interface User {
	id: string;
}
declare const loadUser: (id: string) => Promise<User>;
declare const double: (n: number) => number;

// Return types: original | fallbacks.
export const asyncFallbacks = capsule(
	loadUser,
	on(NotFound, null),
	on({ status: '5xx' }, async () => 'cached'),
);
// A literal value stays literal; a function's return widens as usual ('cached' becomes string).
expect<Equal<Returns<typeof asyncFallbacks>, Promise<User | null | string>>>();
expect<Equal<Parameters<typeof asyncFallbacks>, [id: string]>>();

export const syncStaysSync = capsule(double, on(NotFound, 'nf'));
expect<Equal<Returns<typeof syncStaysSync>, number | 'nf'>>();

export const asyncHandlerOnSync = capsule(
	double,
	on(NotFound, async () => 0),
);
expect<Equal<Returns<typeof asyncHandlerOnSync>, number | Promise<number>>>();

export const voidHandler = capsule(
	double,
	on(NotFound, () => {}),
);
expect<Equal<Returns<typeof voidHandler>, number | undefined>>();

export const throwOnly = capsule(
	double,
	on(NotFound, (e) => {
		throw e;
	}),
);
expect<Equal<Returns<typeof throwOnly>, number>>();

declare const anyFn: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any -- testing that any does not leak
export const noAnyLeak = capsule(anyFn, on(NotFound, null));
expect<Equal<Returns<typeof noAnyLeak>, unknown>>();

declare const alwaysThrows: () => never;
export const neverFn = capsule(alwaysThrows, on(NotFound, 1));
expect<Equal<Returns<typeof neverFn>, 1>>();

// Handlers: any value fits, literals stay literal.
export const orDefault = <T>(value: T) => on(NotFound, value);
export const withFactory = capsule(double, orDefault('none'));
expect<Equal<Returns<typeof withFactory>, number | string>>();
export const unknownResult = capsule(
	double,
	on(NotFound, (): unknown => 1),
);
expect<Equal<Returns<typeof unknownResult>, unknown>>();
export const objectFallback = capsule(() => [1], on(NotFound, []));
expect<Equal<Returns<typeof objectFallback>, number[] | never[]>>();

// What each matcher gives the handler.
on(NotFound, (e, ctx) => {
	expect<Equal<typeof e, NotFound>>();
	expect<Equal<typeof ctx, Ctx>>(); // no status for a class
});
on([NotFound, Timeout], (e) => expect<Equal<typeof e, NotFound | Timeout>>());
on({ code: 'ECONNRESET' }, (e) => expect<Equal<typeof e.code, 'ECONNRESET'>>());
on({ status: 404 }, (_e, ctx) => expect<Equal<typeof ctx.status, number>>());
on(NotFound, { status: 404 }, (e, ctx) => {
	expect<Extends<typeof e, NotFound>>();
	expect<Equal<typeof ctx.status, number>>();
});
on([NotFound, { name: 'TimeoutError' }], (e) =>
	expect<Equal<typeof e, NotFound | { readonly name: 'TimeoutError' }>>(),
);
on({ cause: NotFound }, (e) => expect<Equal<typeof e.cause, NotFound>>());
on({ cause: { cause: { code: 'X' } } }, (e) => expect<Equal<typeof e.cause.cause.code, 'X'>>());
otherwise((e) => expect<Equal<typeof e, unknown>>());
expect<Equal<HttpStatusError['status'], number>>();

// ctx.args follows the wrapped function; this is kept.
capsule(
	async (id: string, n: number) => id + String(n),
	on(NotFound, (_e, { args }) => expect<Equal<typeof args, [id: string, n: number]>>()),
);
export const method = capsule(function (this: { base: number }, n: number) {
	return this.base + n;
});
expect<Equal<ThisParameterType<typeof method>, { base: number }>>();

// Invalid setups are compile errors.
// @ts-expect-error predicates are not matchers: use otherwise()
on((e: unknown) => e instanceof Error, null);
// @ts-expect-error an empty shape would match everything
on({}, null);
// @ts-expect-error shape values are primitives
on({ response: { status: 1 } }, null);
// @ts-expect-error not a status pattern
on({ status: '6xx' }, null);
// @ts-expect-error on() needs what to return
on(NotFound);
// @ts-expect-error otherwise() takes a function
otherwise(null);
const early = otherwise(() => 1);
// @ts-expect-error otherwise() must be last
capsule(double, early, on(NotFound, 1));
const forNumbers = on<typeof NotFound, number, [n: number]>(NotFound, (_e, c) => c.args[0]);
// @ts-expect-error a handler built for other arguments does not fit
capsule(loadUser, forNumbers);
