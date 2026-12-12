// Recipe: define error policies once and spread them at every boundary.
import { capsule, on, otherwise } from '@gplopes/capsule';
import { status } from '@gplopes/capsule/http';

export class ValidationError extends Error {}

declare const logger: { error(message: string, meta: object): void };

/** Missing resources become `null` for callers. */
export const notFoundAsNull = [status(404, () => null)] as const;

/** Top-level boundary: log anything unexpected, then rethrow. Never swallow. */
export const logAndRethrow = otherwise((error, { args }) => {
  logger.error('Unhandled error at boundary', { error, args });
  throw error;
});

declare function loadInvoice(id: string): Promise<{ id: string; total: number }>;

/** (id: string) => Promise<{ id: string; total: number } | null> */
export const getInvoice = capsule(
  loadInvoice,
  ...notFoundAsNull,
  on(ValidationError, (e) => {
    throw e;
  }),
  logAndRethrow,
);
