// Recipe: define handlers once as named constants and reuse them at every boundary.
import { capsule, on, otherwise } from '@gplopes/capsule';

declare const logger: { error(message: string, meta: object): void };

/** Missing resources become `null` for callers. */
export const notFoundIsNull = on({ status: 404 }, null);

/** Last line of defence: log anything unexpected, then rethrow. Never swallow. */
export const logAndRethrow = otherwise((error, { args }) => {
  logger.error('Unhandled error at boundary', { error, args });
  throw error;
});

declare function loadInvoice(id: string): Promise<{ id: string; total: number }>;

/** (id: string) => Promise<{ id: string; total: number } | null> */
export const getInvoice = capsule(
  async (id: string) => loadInvoice(id),
  notFoundIsNull,
  logAndRethrow,
);
