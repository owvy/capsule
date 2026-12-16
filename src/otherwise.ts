import { type Ctx, fail, type Fallback, KIND } from './internal.js';

/**
 * Catch-all for anything not matched by earlier handlers. Must be last, and takes a function.
 * Put custom checks here: return a value, or rethrow. Never receives `AbortError`, so
 * cancellation keeps propagating. A `TimeoutError` (a time limit ran out) is a failure and does arrive.
 *
 * @example otherwise((e) => { logger.error(e); throw e; })
 */
export function otherwise<R, A extends readonly unknown[] = readonly unknown[]>(
	then: (error: unknown, ctx: Ctx<A>) => R,
): Fallback<R, A> {
	if (typeof then !== 'function') {
		fail('otherwise() takes a function — rethrow or return a value');
	}
	return { [KIND]: 'fallback', run: then };
}
