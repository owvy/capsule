// Recipe: a typed fetch client with HTTP fallbacks.
import { capsule, when } from '@gplopes/capsule';
import { assertOk, status } from '@gplopes/capsule/http';

interface Product {
  id: string;
  name: string;
}

export class UpstreamUnavailable extends Error {
  constructor(
    readonly status: number,
    options?: ErrorOptions,
  ) {
    super(`Upstream returned ${String(status)}`, options);
  }
}

declare const cache: { get(id: string): Product | undefined };

/** fetch() network failures are a TypeError with message 'fetch failed' (Node, undici). */
const isNetworkFailure = (e: unknown): e is TypeError =>
  e instanceof TypeError && e.message === 'fetch failed';

/** (id: string, signal?: AbortSignal) => Promise<Product | null> */
export const getProduct = capsule(
  async (id: string, signal?: AbortSignal): Promise<Product> => {
    const response = assertOk(
      await fetch(`https://api.example.com/products/${id}`, { signal: signal ?? null }),
    );
    return (await response.json()) as Product;
  },
  status(404, () => null),
  status('5xx', (_e, { args: [id], status: code }) => {
    const cached = cache.get(id); // ctx.args is typed as [id: string, signal?: AbortSignal]
    if (!cached) throw new UpstreamUnavailable(code);
    return cached;
  }),
  when(isNetworkFailure, (e) => {
    throw new UpstreamUnavailable(0, { cause: e });
  }),
);
