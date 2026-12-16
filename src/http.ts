/* eslint-disable functional/no-this-expressions, functional/no-classes -- HttpStatusError is a public Error subclass, so `instanceof` works */
/** Thrown by `throwIfNotOk` when a `fetch` response is not ok. */
export class HttpStatusError extends Error {
	override readonly name = 'HttpStatusError' as const;
	readonly status: number;
	readonly response: Response;

	constructor(response: Response, options?: ErrorOptions) {
		super(`HTTP ${String(response.status)} ${response.statusText}`.trim(), options);
		this.status = response.status;
		this.response = response;
	}
}

/**
 * `fetch()` does not throw on 4xx/5xx. Call this to make it throw a `HttpStatusError`
 * (which `on({ status })` matches). Returns the response unchanged when it is ok.
 *
 * @example const res = throwIfNotOk(await fetch(url));
 */
export function throwIfNotOk<T extends Response>(response: T): T {
	if (!response.ok) {
		throw new HttpStatusError(response);
	}
	return response;
}
