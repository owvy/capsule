/** Shared test fixtures. */
export class NotFound extends Error {}
export class Timeout extends Error {}
export class Child extends NotFound {}

export const boom = (value: unknown) => (): never => {
	throw value;
};
export const reject = (value: unknown) => (): Promise<never> => Promise.reject(value);

/** Runs `fn` and returns what it threw, so tests can check the exact value (`toBe`), not just that it threw. */
export function thrown(fn: () => unknown): unknown {
	try {
		fn();
	} catch (error) {
		return error;
	}
	throw new Error('expected the function to throw');
}

/** A status matcher built from a runtime value, typed as a valid one so `ctx.status` is available. */
export const statusMatch = (status: unknown): { status: 404 } => invalid({ status });
/** Bypasses the types to test runtime validation of bad input. */
export const invalid = (value: unknown): never => value as never;
