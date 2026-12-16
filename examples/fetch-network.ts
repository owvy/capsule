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
 * Sends a request that is already built. fetch reports a network failure as a `TypeError` whose
 * message differs per runtime ("fetch failed" in Node, "Failed to fetch" in Chrome, "Load failed"
 * in Safari), so match the class, not the message. `AbortError` (a real cancel) still propagates.
 * In a browser, a CORS refusal is the same `TypeError`, so it also counts as no answer.
 */
const send = capsule(
	async (request: Request) => fetch(request),
	on(TypeError, noAnswer),
	on({ name: 'TimeoutError' }, noAnswer), // AbortSignal.timeout ran out
);

/**
 * `fetch`, throwing `NoAnswer` when no answer came. `new Request()` runs first, outside the
 * capsule, so a mistake in the call (a bad URL, a bad header, a body on GET) stays a `TypeError`
 * and is not mistaken for the network.
 */
export const fetchAnswer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
	send(new Request(input, init));

/**
 * Reads a JSON body. The connection can still drop (`TypeError`) or the time limit run out while
 * the body arrives, so those are no answer too. Invalid JSON is a `SyntaxError`: a bad answer, so it propagates.
 */
export const readJson = capsule(
	async (response: Response): Promise<unknown> => response.json(),
	on(TypeError, noAnswer),
	on({ name: 'TimeoutError' }, noAnswer),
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
		return parseStatus(await readJson(throwIfNotOk(response)));
	},
	on(NoAnswer, null),
	on({ status: '5xx' }, null),
);

/** In Node, the reason sits one level down: TypeError('fetch failed', { cause: { code } }). */
export const isUp = capsule(
	async (url: string) => (await fetch(url)).ok,
	on(TypeError, { cause: { code: 'ECONNREFUSED' } }, false),
);
