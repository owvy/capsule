// Recipe: cancellation. `otherwise` never receives AbortError/TimeoutError, so a cancelled
// request keeps propagating unless you opt in with an explicit matcher.
import { capsule, when } from '@gplopes/capsule';
import { status } from '@gplopes/capsule/http';

declare function search(query: string, signal: AbortSignal): Promise<string[]>;

/** (query, signal) => Promise<string[] | 'cancelled'> — a 5xx shows no results, a cancel is explicit. */
export const searchOrEmpty = capsule(
  search,
  when({ name: 'AbortError' }, () => 'cancelled' as const),
  status('5xx', () => [] as string[]),
);
