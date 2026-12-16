import { describe, expectTypeOf, it } from 'vitest';

import { capsule, type HttpStatusError, on, otherwise } from '../src/index.js';

class NotFound extends Error {
	readonly kind = 'not-found' as const;
}
class Timeout extends Error {}
interface User {
	id: string;
}

describe('return type inference', () => {
	it('async: original | fallbacks (values and functions), awaited', () => {
		const fn = capsule(
			async (id: string): Promise<User> => ({ id }),
			on(NotFound, null),
			on({ status: '5xx' }, async () => 'cached' as const),
		);
		expectTypeOf(fn).parameters.toEqualTypeOf<[id: string]>();
		expectTypeOf(fn).returns.toEqualTypeOf<Promise<User | null | 'cached'>>();
	});

	it('sync stays sync', () => {
		const fn = capsule((n: number) => n * 2, on(NotFound, 'nf' as const));
		expectTypeOf(fn).returns.toEqualTypeOf<number | 'nf'>();
	});

	it('an async handler on a sync function adds a Promise, as it does at runtime', () => {
		const fn = capsule(
			(n: number) => n * 2,
			on(NotFound, async () => 'late' as const),
		);
		expectTypeOf(fn).returns.toEqualTypeOf<number | Promise<'late'>>();
		const fallback = capsule(
			(n: number) => n,
			otherwise(async () => 0),
		);
		expectTypeOf(fallback).returns.toEqualTypeOf<number | Promise<number>>();
	});

	it('throw-only handlers add nothing; void handlers add undefined', () => {
		const translate = capsule(
			(): number => 1,
			on(NotFound, () => {
				throw new Error('translated');
			}),
		);
		expectTypeOf(translate).returns.toEqualTypeOf<number>();
		const log = capsule(
			(): number => 1,
			on(NotFound, () => {}),
		);
		expectTypeOf(log).returns.toEqualTypeOf<number | undefined>();
		const asyncVoid = capsule(
			async (): Promise<number> => 1,
			on(NotFound, async () => {}),
		);
		expectTypeOf(asyncVoid).returns.toEqualTypeOf<Promise<number | undefined>>();
	});

	it('any never leaks: any fn → unknown, any handler → unknown', () => {
		const parse = capsule((s: string) => JSON.parse(s), on(SyntaxError, null));
		expectTypeOf(parse).returns.toEqualTypeOf<unknown>();
		const json = capsule(
			async (): Promise<User> => ({ id: '1' }),
			on(NotFound, async () => (await fetch('/x')).json()),
		);
		expectTypeOf(json).returns.toEqualTypeOf<Promise<unknown>>();
	});

	it('never-returning fn → just the fallbacks; T | Promise<T> distributes', () => {
		const never = capsule(
			(): never => {
				throw new NotFound();
			},
			on(NotFound, 1 as const),
		);
		expectTypeOf(never).returns.toEqualTypeOf<1>();
		const mixed = capsule((x: boolean) => (x ? (1 as const) : Promise.resolve(2)), on(NotFound, 'nf' as const));
		expectTypeOf(mixed).returns.toEqualTypeOf<1 | 'nf' | Promise<number | 'nf'>>();
	});

	it('no handlers: unchanged signature; generics erased and sync', () => {
		const fn = capsule(async (a: string, b?: number) => a + String(b));
		expectTypeOf(fn).parameters.toEqualTypeOf<[a: string, b?: number | undefined]>();
		expectTypeOf(fn).returns.toEqualTypeOf<Promise<string>>();
		expectTypeOf(capsule(<T>(x: T): T => x)).returns.toEqualTypeOf<unknown>();
	});

	it('named handlers compose (shared policies without arrays)', () => {
		const notFoundIsNull = on({ status: 404 }, null);
		const logAndRethrow = otherwise((e) => {
			throw e;
		});
		const fn = capsule(async (): Promise<string> => 'ok', notFoundIsNull, logAndRethrow);
		expectTypeOf(fn).returns.toEqualTypeOf<Promise<string | null>>();
	});

	it('more than 6 handlers still works', () => {
		const fn = capsule(
			(): number => 1,
			on(NotFound, 1 as const),
			on(NotFound, 2 as const),
			on(NotFound, 3 as const),
			on(NotFound, 4 as const),
			on(NotFound, 5 as const),
			on(NotFound, 6 as const),
			otherwise(() => 'seven' as const),
		);
		expectTypeOf(fn).returns.toEqualTypeOf<number | 'seven'>();
	});
});

describe('error typing per matcher', () => {
	it('class → instance (one or several)', () => {
		on(NotFound, (e) => {
			expectTypeOf(e).toEqualTypeOf<NotFound>();
			expectTypeOf(e.kind).toEqualTypeOf<'not-found'>();
		});
		on([NotFound, Timeout], (e) => expectTypeOf(e).toEqualTypeOf<NotFound | Timeout>());
	});

	it('shape → the shape; status → ctx.status: number', () => {
		on({ code: 'ECONNRESET' }, (e, ctx) => {
			expectTypeOf(e.code).toEqualTypeOf<'ECONNRESET'>();
			expectTypeOf(ctx).not.toHaveProperty('status');
		});
		on({ status: '5xx', code: 'X' }, (e, ctx) => {
			expectTypeOf(ctx.status).toEqualTypeOf<number>();
			expectTypeOf(e.code).toEqualTypeOf<'X'>();
			expectTypeOf(e).not.toHaveProperty('status');
		});
		on({ status: [404, 409] }, null);
	});

	it('class + shape → instance & shape; status → ctx.status', () => {
		on(NotFound, { code: 'X' }, (e, ctx) => {
			expectTypeOf(e).toEqualTypeOf<NotFound & { readonly code: 'X' }>();
			expectTypeOf(ctx).not.toHaveProperty('status');
		});
		on([NotFound, Timeout], { status: 404 }, (e, ctx) => {
			expectTypeOf(e).toExtend<NotFound | Timeout>();
			expectTypeOf(ctx.status).toEqualTypeOf<number>();
		});
		const lookup = capsule(async (id: string) => id.length, on(NotFound, { status: 404 }, null));
		expectTypeOf(lookup).returns.toEqualTypeOf<Promise<number | null>>();
	});

	it('cause → the class instance, or the nested shape', () => {
		on({ cause: NotFound }, (e) => expectTypeOf(e.cause).toEqualTypeOf<NotFound>());
		on({ cause: [NotFound, Timeout] }, (e) => expectTypeOf(e.cause).toEqualTypeOf<NotFound | Timeout>());
		on({ cause: { code: 'ECONNREFUSED' } }, (e) => expectTypeOf(e.cause.code).toEqualTypeOf<'ECONNREFUSED'>());
		on(TypeError, { cause: { code: 'ECONNREFUSED' } }, (e) => {
			expectTypeOf(e).toExtend<TypeError>();
			expectTypeOf(e.cause.code).toEqualTypeOf<'ECONNREFUSED'>();
		});
		on({ cause: 'quota' }, (e) => expectTypeOf(e.cause).toEqualTypeOf<'quota'>());
	});

	it('otherwise → unknown', () => {
		otherwise((e) => expectTypeOf(e).toEqualTypeOf<unknown>());
	});

	it('HttpStatusError exposes status and response', () => {
		expectTypeOf<HttpStatusError['status']>().toEqualTypeOf<number>();
		expectTypeOf<HttpStatusError['response']>().toEqualTypeOf<Response>();
	});
});

describe('strictness: invalid setups are compile errors', () => {
	it('matchers', () => {
		// @ts-expect-error predicates are not matchers: use otherwise()
		on((e: unknown) => e instanceof Error, null);
		// @ts-expect-error empty shape
		on({}, null);
		// @ts-expect-error shape values must be primitives
		on({ response: { status: 1 } }, null);
		// @ts-expect-error not a status pattern
		on({ status: '6xx' }, null);
		// @ts-expect-error status is reserved for HTTP codes
		on({ status: 'failed' }, null);
		// @ts-expect-error a string is not a matcher
		on('NotFound', null);
		// @ts-expect-error a missing then would return undefined for every match
		on(NotFound);
		// @ts-expect-error an empty cause shape
		on({ cause: {} }, null);
		// @ts-expect-error a predicate is not a cause matcher either
		on({ cause: (e: unknown) => e instanceof Error }, null);
		// @ts-expect-error the three-argument form starts with a class
		on({ code: 'A' }, { code: 'B' }, null);
		// @ts-expect-error its second argument is a shape, not a class
		on(NotFound, Timeout, null);
		// @ts-expect-error empty shape
		on(NotFound, {}, null);
	});

	it('otherwise takes a function, must be last and unique', () => {
		// @ts-expect-error a value would silence every error
		otherwise(null);
		const fb = otherwise(() => 1);
		const h = on(Error, 1);
		// @ts-expect-error otherwise not last
		capsule(() => 1, fb, h);
		// @ts-expect-error two otherwise
		capsule(() => 1, fb, fb);
		// @ts-expect-error plain objects are not handlers
		capsule(() => 1, { test: () => true, run: () => 1 });
	});
});

describe('this and args', () => {
	it('preserves this type', () => {
		const m = capsule(function (this: { base: number }, n: number) {
			return this.base + n;
		});
		expectTypeOf(m).thisParameter.toEqualTypeOf<{ base: number }>();
	});

	it('ctx.args is inferred from the function for inline handlers', () => {
		capsule(
			async (id: string, n: number) => id + String(n),
			on(NotFound, (_e, ctx) => {
				expectTypeOf(ctx.args).toEqualTypeOf<[id: string, n: number]>();
				return null;
			}),
			on({ status: 404 }, (_e, { args: [id], status }) => {
				expectTypeOf(id).toEqualTypeOf<string>();
				expectTypeOf(status).toEqualTypeOf<number>();
			}),
			otherwise((_e, { args: [, n] }) => n),
		);
	});

	it('pre-built handlers with other arg types are rejected', () => {
		const numeric = on<typeof NotFound, number, [n: number]>(NotFound, (_e, c) => c.args[0]);
		// @ts-expect-error handler expecting numeric args does not fit a string-arg function
		capsule(async (id: string) => id, numeric);
	});
});
