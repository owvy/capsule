import { describe, expect, it, vi } from 'vitest';

import { capsule, HttpStatusError, on } from './index.js';
import { boom, statusMatch, thrown } from './test/fixtures.js';

describe('on({ status })', () => {
	const statusOf = (error: unknown, status: unknown): unknown =>
		capsule(
			boom(error),
			on(statusMatch(status), (_e, ctx) => ctx.status),
		)();

	it('reads status, statusCode and response.status', () => {
		expect(statusOf({ status: 404 }, 404)).toBe(404);
		expect(statusOf({ statusCode: 502 }, '5xx')).toBe(502);
		expect(statusOf({ response: { status: 503 } }, '5xx')).toBe(503);
		expect(statusOf({ status: 'x', statusCode: 418 }, 418)).toBe(418);
		const httpError = new HttpStatusError(new Response(null, { status: 500 }));
		expect(statusOf(httpError, '5xx')).toBe(500);
	});

	it('accepts a code, a list, or a class', () => {
		expect(statusOf({ status: 409 }, [404, 409])).toBe(409);
		const notFound = { status: 404 };
		expect(thrown(() => statusOf(notFound, '5xx'))).toBe(notFound);
	});

	it('ignores non-integers, out-of-range values, and errors without a status', () => {
		const errors = [
			{ status: 404.5 },
			{ status: 99 },
			{ status: 600 },
			{ status: '404' },
			{ response: null },
			new Error('x'),
		];
		for (const error of errors) {
			expect(thrown(() => statusOf(error, '4xx'))).toBe(error);
		}
	});

	it('accepts exactly 100 to 599 and skips an invalid field for the next one', () => {
		expect(statusOf({ status: 100 }, '1xx')).toBe(100);
		expect(statusOf({ status: 599 }, 599)).toBe(599);
		expect(statusOf({ status: 99, statusCode: 404 }, 404)).toBe(404);
		expect(statusOf({ status: 600, statusCode: 503 }, 503)).toBe(503);
	});

	it('a class covers its hundred and nothing more', () => {
		expect(statusOf({ status: 499 }, '4xx')).toBe(499);
		const serverError = { status: 500 };
		expect(thrown(() => statusOf(serverError, '4xx'))).toBe(serverError);
		const informational = { status: 199 };
		expect(thrown(() => statusOf(informational, '2xx'))).toBe(informational);
	});

	it('combines with other keys', () => {
		const err = Object.assign(new HttpStatusError(new Response(null, { status: 409 })), {
			code: 'EMAIL_TAKEN',
		});
		expect(capsule(boom(err), on({ status: 409, code: 'EMAIL_TAKEN' }, 'taken'))()).toBe('taken');
		expect(() => capsule(boom(err), on({ status: 409, code: 'OTHER' }, 'taken'))()).toThrow(err);
	});

	it('adds ctx.status only for status shapes', () => {
		const seen = vi.fn();
		const coded = Object.assign(new Error(), { code: 'A' });
		capsule(
			boom(coded),
			on({ code: 'A' }, (_e, ctx) => seen(ctx)),
		)();
		expect(seen).toHaveBeenCalledWith({ args: [] });
	});
});
