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

	it('otherwise → unknown', () => {
		otherwise((e) => expectTypeOf(e).toEqualTypeOf<unknown>());
	});

	it('HttpStatusError exposes status and response', () => {
		expectTypeOf<HttpStatusError['status']>().toEqualTypeOf<number>();
		expectTypeOf<HttpStatusError['response']>().toEqualTypeOf<Response>();
	});
});
