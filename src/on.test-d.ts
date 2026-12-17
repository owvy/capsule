import { describe, expectTypeOf, it } from 'vitest';

import { capsule, type HttpStatusError, on, otherwise } from './index.js';

class NotFound extends Error {
	readonly kind = 'not-found' as const;
}
class Timeout extends Error {}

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

	it('a nested cause is typed at every depth; status stays out of the error type', () => {
		on({ cause: { cause: NotFound } }, (e) => expectTypeOf(e.cause.cause).toEqualTypeOf<NotFound>());
		on({ cause: { cause: { code: 'X', status: '5xx' } } }, (e) => {
			expectTypeOf(e.cause.cause.code).toEqualTypeOf<'X'>();
			expectTypeOf(e.cause.cause).not.toHaveProperty('status');
		});
	});

	it('a list of classes and shapes → any of them; no ctx.status', () => {
		on([NotFound, { name: 'TimeoutError' }], (e, ctx) => {
			expectTypeOf(e).toEqualTypeOf<NotFound | { readonly name: 'TimeoutError' }>();
			expectTypeOf(ctx).not.toHaveProperty('status');
		});
		on([{ status: 404 }, { code: 'X' }], (_e, ctx) => expectTypeOf(ctx).not.toHaveProperty('status'));
		on({ cause: [NotFound, { code: 'X' }] }, (e) => {
			expectTypeOf(e.cause).toEqualTypeOf<NotFound | { readonly code: 'X' }>();
		});
		// @ts-expect-error a predicate is not data
		on([NotFound, (e: unknown) => e instanceof Timeout], 1);
		// @ts-expect-error an empty shape matches everything
		on([NotFound, {}], 1);
		// @ts-expect-error shape values are primitives
		on([{ nested: { a: 1 } }], 1);
	});

	it('otherwise → unknown', () => {
		otherwise((e) => expectTypeOf(e).toEqualTypeOf<unknown>());
	});

	it('HttpStatusError exposes status and response', () => {
		expectTypeOf<HttpStatusError['status']>().toEqualTypeOf<number>();
		expectTypeOf<HttpStatusError['response']>().toEqualTypeOf<Response>();
	});
});

describe('what a handler returns', () => {
	it('keeps a literal as written, without as const', () => {
		expectTypeOf(capsule((n: number) => n, on(NotFound, 'nf'))).returns.toEqualTypeOf<number | 'nf'>();
		expectTypeOf(capsule((n: number) => n, on(NotFound, false))).returns.toEqualTypeOf<number | false>();
		expectTypeOf(capsule(() => 'sent' as const, on(NotFound, 'offline'))).returns.toEqualTypeOf<'sent' | 'offline'>();
	});

	it('infers objects and arrays as usual (not readonly)', () => {
		expectTypeOf(capsule(() => [1], on(NotFound, []))).returns.toExtend<number[]>();
		expectTypeOf(
			capsule(
				() => ({ error: 'none' }),
				on(NotFound, (e) => ({ error: e.message })),
			),
		).returns.toEqualTypeOf<{
			error: string;
		}>();
	});

	it('accepts any value: a generic T, or a handler that returns unknown', () => {
		// A handler factory: an unconstrained T must still fit (it widens 'none' to string, as T does).
		const orDefault = <T>(value: T) => on(NotFound, value);
		expectTypeOf(capsule((n: number) => n, orDefault('none'))).returns.toEqualTypeOf<number | string>();
		expectTypeOf(
			capsule(
				(n: number) => n,
				on(NotFound, (): unknown => 1),
			),
		).returns.toEqualTypeOf<unknown>();
	});

	it('a void handler still adds undefined', () => {
		expectTypeOf(
			capsule(
				(n: number) => n,
				on(NotFound, () => {}),
			),
		).returns.toEqualTypeOf<number | undefined>();
	});
});
