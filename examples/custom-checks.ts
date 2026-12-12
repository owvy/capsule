// Recipe: anything that needs logic goes in otherwise(). Return a value, or rethrow.
import { capsule, on, otherwise } from '@gplopes/capsule';

declare function search(query: string, signal: AbortSignal): Promise<string[]>;

/** (query, signal) => Promise<string[] | 'cancelled'> */
export const searchProducts = capsule(
  search,
  on({ name: 'AbortError' }, 'cancelled' as const), // opt in: otherwise() never sees cancellation
  otherwise((e) => {
    if (e instanceof Error && e.message.includes('rate limit')) return [];
    throw e;
  }),
);
