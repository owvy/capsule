// Recipe: cancellation keeps propagating through `otherwise`.
import { capsule, otherwise, when } from '@gplopes/capsule';

declare function search(query: string, signal: AbortSignal): Promise<string[]>;

/** Ignore cancellations explicitly; everything else falls back to an empty list. */
export const searchOrEmpty = capsule(
  search,
  when({ name: 'AbortError' }, () => 'cancelled' as const),
  otherwise(() => [] as string[]),
);
