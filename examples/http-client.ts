// Recipe: a typed fetch client with HTTP fallbacks.
import { capsule, on } from '@gplopes/capsule';
import { assertOk, status } from '@gplopes/capsule/http';

interface Product {
  id: string;
  name: string;
}

export class UpstreamUnavailable extends Error {
  constructor(readonly status: number) {
    super(`Upstream returned ${String(status)}`);
  }
}

declare const cache: { get(id: string): Product | undefined };

/** (id: string, signal?: AbortSignal) => Promise<Product | null | undefined> */
export const getProduct = capsule(
  async (id: string, signal?: AbortSignal): Promise<Product> => {
    const response = assertOk(
      await fetch(`https://api.example.com/products/${id}`, { signal: signal ?? null }),
    );
    return (await response.json()) as Product;
  },
  status(404, () => null),
  status('5xx', (_e, { args: [id], status: code }) => {
    const cached = typeof id === 'string' ? cache.get(id) : undefined;
    if (!cached) throw new UpstreamUnavailable(code);
    return cached;
  }),
  on(TypeError, () => {
    // fetch() network failures surface as TypeError
    throw new UpstreamUnavailable(0);
  }),
);
