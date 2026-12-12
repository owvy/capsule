// Recipe: define error policies once and spread them at every boundary.
// Declare policy arrays `as const` so their order (and `otherwise` being last) is preserved.
import { capsule, otherwise } from '@gplopes/capsule';
import { status } from '@gplopes/capsule/http';

declare const logger: { error(message: string, meta: object): void };

/** Missing resources become `null` for callers; anything unexpected is logged and rethrown. */
export const readPolicy = [
  status(404, () => null),
  otherwise((error, { args }) => {
    logger.error('Unhandled error at boundary', { error, args });
    throw error;
  }),
] as const;

declare function loadInvoice(id: string): Promise<{ id: string; total: number }>;

/** (id: string) => Promise<{ id: string; total: number } | null> */
export const getInvoice = capsule(async (id: string) => loadInvoice(id), ...readPolicy);
