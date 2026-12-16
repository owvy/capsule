// Recipe: a typed fetch client with HTTP fallbacks.
import { capsule, on, throwIfNotOk } from '@owvy/capsule';

import { fetchAnswer, NoAnswer } from './fetch-network.js';

interface Product {
	id: string;
	name: string;
}

export class UpstreamUnavailable extends Error {
	readonly status: number;

	constructor(status: number, options?: ErrorOptions) {
		super(`Upstream returned ${String(status)}`, options);
		this.status = status;
	}
}

declare const cache: { get: (id: string) => Product | undefined };
/** Validate the response body (zod, valibot, a hand-written guard…). */
declare function parseProduct(body: unknown): Product;

/** (id: string, signal?: AbortSignal) => Promise<Product | null> */
export const getProduct = capsule(
	async (id: string, signal?: AbortSignal): Promise<Product> => {
		const url = `https://api.example.com/products/${id}`;
		const response = throwIfNotOk(await fetchAnswer(url, { signal: signal ?? null }));
		return parseProduct(await response.json());
	},
	on({ status: 404 }, null),
	on({ status: '5xx' }, (e, { args: [id], status }) => {
		const cached = cache.get(id); // ctx.args is typed as [id: string, signal?: AbortSignal]
		if (!cached) {
			throw new UpstreamUnavailable(status, { cause: e });
		}
		return cached;
	}),
	// No answer at all (offline, refused, timed out). Not on(TypeError): parseProduct could throw one too.
	on(NoAnswer, (e) => {
		throw new UpstreamUnavailable(0, { cause: e });
	}),
);
