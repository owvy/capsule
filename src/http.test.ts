import { describe, expect, it } from 'vitest';

import { capsule, HttpStatusError, on, throwIfNotOk } from './index.js';
import { thrown } from './test/fixtures.js';

describe('throwIfNotOk / HttpStatusError', () => {
	it('throws HttpStatusError with status and response when not ok', () => {
		const response = new Response('nope', { status: 404, statusText: 'Not Found' });
		expect(() => throwIfNotOk(response)).toThrow(HttpStatusError);
		const e = thrown(() => throwIfNotOk(response)) as HttpStatusError;
		expect([e.name, e.status, e.response, e.message]).toStrictEqual([
			'HttpStatusError',
			404,
			response,
			'HTTP 404 Not Found',
		]);
	});

	it('returns the same response when ok, and supports cause', () => {
		const response = new Response('ok');
		expect(throwIfNotOk(response)).toBe(response);
		const cause = new Error('root');
		const error = new HttpStatusError(new Response(null, { status: 500 }), { cause });
		expect([error.cause, error.message]).toStrictEqual([cause, 'HTTP 500']);
	});

	it('works end to end with on({ status })', async () => {
		const fn = capsule(async () => throwIfNotOk(new Response(null, { status: 404 })), on({ status: 404 }, null));
		await expect(fn()).resolves.toBeNull();
	});
});
