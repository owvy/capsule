import { fail, isObjectLike } from './internal.js';

/** HTTP status for the reserved `status` key: a code, a list of codes, or a class like `'5xx'`. */
export type StatusPattern = number | readonly number[] | `${1 | 2 | 3 | 4 | 5}xx`;

/** HTTP status from `.status`, `.statusCode` or `.response.status`; integer 100–599 or undefined. */
export function getStatus(error: Record<PropertyKey, unknown>): number | undefined {
	const response = error['response'];
	return [error['status'], error['statusCode'], isObjectLike(response) ? response['status'] : undefined].find(
		isStatusCode,
	);
}

function isStatusCode(value: unknown): value is number {
	// Stryker disable next-line ConditionalExpression: Number.isSafeInteger already rejects non-numbers; typeof narrows the type
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 100 && value <= 599;
}

export function toStatusMatcher(pattern: unknown): (code: number) => boolean {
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
