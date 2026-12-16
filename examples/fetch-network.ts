// Recipe: fetch that gets no answer at all. throwIfNotOk covers HTTP errors (an answer);
// this covers the other half: offline, refused, dropped, or past its time limit.
import { capsule, on, throwIfNotOk } from '@owvy/capsule';

/** A request that got no answer. The original error is its `cause`. */
export class NoAnswer extends Error {
	override readonly name = 'NoAnswer';
}

const noAnswer = (error: unknown): never => {
	throw new NoAnswer('The request got no answer', { cause: error });
};

/**
 * `fetch`, throwing `NoAnswer` when no answer came. fetch reports a network failure as a
 * `TypeError` whose message differs per runtime ("fetch failed" in Node, "Failed to fetch" in
 * Chrome, "Load failed" in Safari), so match the class, not the message. That is narrow enough
 * here because the wrapped function is fetch alone. `AbortError` (a real cancel) still propagates.
 */
export const fetchAnswer = capsule(
	async (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
	on(TypeError, noAnswer),
	on({ name: 'TimeoutError' }, noAnswer), // AbortSignal.timeout ran out
);

interface Status {
	healthy: boolean;
}
/** Validate the response body (zod, valibot, a hand-written guard…). */
declare function parseStatus(body: unknown): Status;

/** () => Promise<Status | null>: null while the service is unreachable or failing. */
export const serviceStatus = capsule(
	async () => {
		const response = await fetchAnswer('https://status.example.com', { signal: AbortSignal.timeout(5000) });
		return parseStatus(await throwIfNotOk(response).json());
	},
	on(NoAnswer, null),
	on({ status: '5xx' }, null),
);

/** In Node, the reason sits one level down: TypeError('fetch failed', { cause: { code } }). */
export const isUp = capsule(
	async (url: string) => (await fetch(url)).ok,
	on(TypeError, { cause: { code: 'ECONNREFUSED' } }, false),
);
