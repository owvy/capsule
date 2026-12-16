import { describe, expect, it, vi } from 'vitest';

import { capsule, HttpStatusError, on, otherwise, throwIfNotOk } from '../src/index.js';

class NotFound extends Error {}
class Timeout extends Error {}
class Child extends NotFound {}

const boom = (value: unknown) => (): never => {
	throw value;
};
const reject = (value: unknown) => (): Promise<never> => Promise.reject(value);

/** Runs `fn` and returns what it threw, so tests can check the exact value (`toBe`), not just that it threw. */
function thrown(fn: () => unknown): unknown {
	try {
		fn();
	} catch (error) {
		return error;
	}
	throw new Error('expected the function to throw');
}

/** Bypasses the types to test runtime validation of bad input. */
/** A status matcher built from a runtime value, typed as a valid one so `ctx.status` is available. */
const statusMatch = (status: unknown): { status: 404 } => invalid({ status });
const invalid = (value: unknown): never => value as never;

describe('capsule — core semantics', () => {
	it('no handlers: returns value / rethrows the same error', async () => {
		expect(capsule(() => 1)()).toBe(1);
		const err = new Error('x');
		expect(() => capsule(boom(err))()).toThrow(err);
		await expect(capsule(reject(err))()).rejects.toBe(err);
	});

	it('unmatched errors rethrow unchanged (sync and async)', async () => {
		const err = new Timeout();
		expect(() => capsule(boom(err), on(NotFound, null))()).toThrow(err);
		await expect(capsule(reject(err), on(NotFound, null))()).rejects.toBe(err);
	});

	it('first match wins; exactly one handler runs', () => {
		const second = vi.fn();
		expect(capsule(boom(new NotFound()), on(Error, 'first'), on(NotFound, second))()).toBe('first');
		expect(second).not.toHaveBeenCalled();
	});

	it('then can be a value or a function', () => {
		expect(capsule(boom(new NotFound()), on(NotFound, null))()).toBeNull();
		expect(capsule(boom(new NotFound()), on(NotFound, 0))()).toBe(0);
		expect(
			capsule(
				boom(new NotFound()),
				on(NotFound, () => 'computed'),
			)(),
		).toBe('computed');
	});

	it('async handler results are awaited', async () => {
		const fn = capsule(
			reject(new NotFound()),
			on(NotFound, () => Promise.resolve('cached')),
		);
		await expect(fn()).resolves.toBe('cached');
	});

	it('an async handler on a sync function returns its promise (as the types say)', async () => {
		const result = capsule(
			boom(new NotFound()),
			on(NotFound, async () => 'late'),
		)();
		expect(result).toBeInstanceOf(Promise);
		await expect(result).resolves.toBe('late');
	});

	it('throwing in a handler translates the error and stops matching', async () => {
		const later = vi.fn();
		const translated = new Error('translated');
		const fn = capsule(
			boom(new NotFound()),
			on(NotFound, () => {
				throw translated;
			}),
			otherwise(later),
		);
		expect(() => fn()).toThrow(translated);
		expect(later).not.toHaveBeenCalled();
		const asyncFn = capsule(
			reject(new NotFound()),
			on(NotFound, () => Promise.reject(translated)),
		);
		await expect(asyncFn()).rejects.toBe(translated);
	});

	it('passes successful values through untouched', async () => {
		const value = { a: 1 };
		expect(
			capsule(
				() => value,
				otherwise(() => null),
			)(),
		).toBe(value);
		await expect(
			capsule(
				async () => value,
				otherwise(() => null),
			)(),
		).resolves.toBe(value);
	});
});

describe('on(Class)', () => {
	it('matches instances and subclasses', () => {
		expect(capsule(boom(new Child()), on(NotFound, 'parent'))()).toBe('parent');
	});

	it('matches any class in a list', () => {
		const h = on([NotFound, Timeout], (e) => e.constructor.name);
		expect(capsule(boom(new Timeout()), h)()).toBe('Timeout');
		expect(capsule(boom(new NotFound()), h)()).toBe('NotFound');
	});

	it('works with built-ins like DOMException', () => {
		const err = new DOMException('quota', 'QuotaExceededError');
		expect(capsule(boom(err), on(DOMException, 'dom'))()).toBe('dom');
	});

	it('cross-realm errors are not instanceof matches; a shape still works', async () => {
		const { runInNewContext } = await import('node:vm');
		const foreign = runInNewContext('new Error("foreign")') as unknown;
		expect(thrown(() => capsule(boom(foreign), on(Error, 'hit'))())).toBe(foreign);
		expect(capsule(boom(foreign), on({ message: 'foreign' }, 'shape'))()).toBe('shape');
	});
});

describe('on(shape)', () => {
	it('all keys must be present and equal (Object.is)', () => {
		const coded = Object.assign(new Error('x'), { code: 'A', retry: true });
		expect(capsule(boom(coded), on({ code: 'A', retry: true }, 'hit'))()).toBe('hit');
		expect(() => capsule(boom(coded), on({ code: 'A', retry: false }, 'hit'))()).toThrow(coded);
		const nan = Object.assign(new Error('x'), { value: NaN, zero: -0 });
		expect(capsule(boom(nan), on({ value: NaN }, 'nan'))()).toBe('nan');
		expect(() => capsule(boom(nan), on({ zero: 0 }, 'zero'))()).toThrow(nan);
	});

	it('undefined values only match a present key', () => {
		const bug = new TypeError('bug');
		expect(() => capsule(boom(bug), on({ code: undefined }, 'swallowed'))()).toThrow(bug);
		const explicit = Object.assign(new Error('x'), { code: undefined });
		expect(capsule(boom(explicit), on({ code: undefined }, 'ok'))()).toBe('ok');
	});

	it('symbol keys and inherited properties count', () => {
		const tag = Symbol('tag');
		const tagged = Object.assign(new Error(), { [tag]: 1 });
		expect(capsule(boom(tagged), on({ [tag]: 1 }, 'sym'))()).toBe('sym');
		class Named extends Error {}
		Named.prototype.name = 'Named';
		expect(capsule(boom(new Named()), on({ name: 'Named' }, 'hit'))()).toBe('hit');
	});

	it('never matches primitives or nullish values', () => {
		for (const value of ['boom', 42, null, undefined]) {
			expect(thrown(() => capsule(boom(value), on({ code: 'X' }, 'shape'))())).toBe(value);
		}
	});
});

describe('on(Class, shape)', () => {
	class HostError extends Error {
		readonly status: number;
		constructor(status: number) {
			super('host');
			this.status = status;
		}
	}

	it('needs the class and the shape to match', () => {
		const h = on(HostError, { status: 404 }, 'gone');
		expect(capsule(boom(new HostError(404)), h)()).toBe('gone');
		const other404 = Object.assign(new Error('x'), { status: 404 });
		expect(thrown(() => capsule(boom(other404), h)())).toBe(other404);
		const refused = new HostError(409);
		expect(thrown(() => capsule(boom(refused), h)())).toBe(refused);
	});

	it('takes a list of classes, a plain shape, and passes ctx.status for status shapes', () => {
		const coded = Object.assign(new Timeout(), { code: 'A' });
		expect(capsule(boom(coded), on([NotFound, Timeout], { code: 'A' }, 'hit'))()).toBe('hit');
		const fn = capsule(
			boom(new HostError(503)),
			on(HostError, { status: '5xx' }, (_e, { status }) => status),
		);
		expect(fn()).toBe(503);
	});

	it('an explicit undefined fallback is still the two-argument form', () => {
		expect(capsule(boom(new NotFound()), on(NotFound, undefined))()).toBeUndefined();
	});
});

describe('on({ cause })', () => {
	// Node's fetch: TypeError('fetch failed') with the reason one level down.
	const refused = () =>
		new TypeError('fetch failed', { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) });

	it('matches a shape against error.cause', () => {
		const h = on({ cause: { code: 'ECONNREFUSED' } }, 'offline');
		expect(capsule(boom(refused()), h)()).toBe('offline');
		const other = new TypeError('fetch failed', { cause: Object.assign(new Error(), { code: 'EPIPE' }) });
		expect(thrown(() => capsule(boom(other), h)())).toBe(other);
		const noCause = new TypeError('fetch failed');
		expect(thrown(() => capsule(boom(noCause), h)())).toBe(noCause);
	});

	it('takes classes, nests, and still compares primitives', () => {
		const wrapped = new Error('outer', { cause: new NotFound() });
		expect(capsule(boom(wrapped), on({ cause: NotFound }, 'nf'))()).toBe('nf');
		expect(capsule(boom(wrapped), on({ cause: [Timeout, NotFound] }, 'list'))()).toBe('list');
		const deep = new Error('a', { cause: new Error('b', { cause: Object.assign(new Error(), { code: 'X' }) }) });
		expect(capsule(boom(deep), on({ cause: { cause: { code: 'X' } } }, 'deep'))()).toBe('deep');
		expect(capsule(boom(new Error('x', { cause: 'quota' })), on({ cause: 'quota' }, 'text'))()).toBe('text');
		const upstream = new Error('x', { cause: { statusCode: 503 } });
		expect(capsule(boom(upstream), on({ cause: { status: '5xx' } }, 'down'))()).toBe('down');
	});

	it('works after a class, and a throwing cause getter is no match', () => {
		expect(capsule(boom(refused()), on(TypeError, { cause: { code: 'ECONNREFUSED' } }, 'offline'))()).toBe('offline');
		const getter = Object.defineProperty(new Error('x'), 'cause', {
			get() {
				throw new Error('getter boom');
			},
		});
		expect(thrown(() => capsule(boom(getter), on({ cause: { code: 'X' } }, 1))())).toBe(getter);
	});
});

describe('on({ status })', () => {
	const statusOf = (error: unknown, status: unknown): unknown =>
		capsule(
			boom(error),
			on(statusMatch(status), (_e, ctx) => ctx.status),
		)();

	it('reads status, statusCode and response.status', () => {
		expect(statusOf({ status: 404 }, 404)).toBe(404);
		expect(statusOf({ statusCode: 502 }, '5xx')).toBe(502);
		expect(statusOf({ response: { status: 503 } }, '5xx')).toBe(503);
		expect(statusOf({ status: 'x', statusCode: 418 }, 418)).toBe(418);
		const httpError = new HttpStatusError(new Response(null, { status: 500 }));
		expect(statusOf(httpError, '5xx')).toBe(500);
	});

	it('accepts a code, a list, or a class', () => {
		expect(statusOf({ status: 409 }, [404, 409])).toBe(409);
		const notFound = { status: 404 };
		expect(thrown(() => statusOf(notFound, '5xx'))).toBe(notFound);
	});

	it('ignores non-integers, out-of-range values, and errors without a status', () => {
		const errors = [
			{ status: 404.5 },
			{ status: 99 },
			{ status: 600 },
			{ status: '404' },
			{ response: null },
			new Error('x'),
		];
		for (const error of errors) {
			expect(thrown(() => statusOf(error, '4xx'))).toBe(error);
		}
	});

	it('combines with other keys', () => {
		const err = Object.assign(new HttpStatusError(new Response(null, { status: 409 })), {
			code: 'EMAIL_TAKEN',
		});
		expect(capsule(boom(err), on({ status: 409, code: 'EMAIL_TAKEN' }, 'taken'))()).toBe('taken');
		expect(() => capsule(boom(err), on({ status: 409, code: 'OTHER' }, 'taken'))()).toThrow(err);
	});

	it('adds ctx.status only for status shapes', () => {
		const seen = vi.fn();
		const coded = Object.assign(new Error(), { code: 'A' });
		capsule(
			boom(coded),
			on({ code: 'A' }, (_e, ctx) => seen(ctx)),
		)();
		expect(seen).toHaveBeenCalledWith({ args: [] });
	});
});

describe('otherwise()', () => {
	it('receives raw non-Error throwables', () => {
		const fallback = vi.fn(() => 'fb');
		expect(capsule(boom('boom'), on(Error, 'error'), otherwise(fallback))()).toBe('fb');
		expect(fallback).toHaveBeenCalledWith('boom', { args: [] });
		expect(
			capsule(
				boom(null),
				otherwise(() => 'null'),
			)(),
		).toBe('null');
	});

	it('is where custom checks live', () => {
		const fn = capsule(
			boom(new Error('quota exceeded')),
			otherwise((e) => {
				if (e instanceof Error && e.message.includes('quota')) {
					return 'quota';
				}
				throw e;
			}),
		);
		expect(fn()).toBe('quota');
	});

	it('never receives AbortError; explicit on() can', async () => {
		const fallback = vi.fn();
		const abort = AbortSignal.abort().reason as Error;
		await expect(capsule(reject(abort), otherwise(fallback))()).rejects.toBe(abort);
		expect(fallback).not.toHaveBeenCalled();
		const cancellable = capsule(reject(abort), on({ name: 'AbortError' }, 'cancelled'), otherwise(fallback));
		await expect(cancellable()).resolves.toBe('cancelled');
	});
});

describe('otherwise() and timeouts', () => {
	it('receives a TimeoutError: a time limit running out is a failure', async () => {
		const timeout = new DOMException('t', 'TimeoutError');
		const fn = capsule(
			reject(timeout),
			otherwise((e) => (e === timeout ? 'timed out' : 'other')),
		);
		await expect(fn()).resolves.toBe('timed out');
	});

	it('receives the TimeoutError of a real AbortSignal.timeout', async () => {
		const signal = AbortSignal.timeout(1);
		await new Promise((resolve) => {
			signal.addEventListener('abort', resolve, { once: true });
		});
		const fn = capsule(
			reject(signal.reason as Error),
			otherwise((e: unknown) => (e as Error).name),
		);
		await expect(fn()).resolves.toBe('TimeoutError');
	});
});

describe('resilience', () => {
	it('throwing getters and revoked proxies count as no match', () => {
		expect.assertions(3);
		const getterBoom = Object.defineProperty({}, 'code', {
			get() {
				throw new Error('getter boom');
			},
		});
		expect(thrown(() => capsule(boom(getterBoom), on({ code: 'X' }, 1))())).toBe(getterBoom);
		const { proxy, revoke } = Proxy.revocable({}, {});
		revoke();
		expect(thrown(() => capsule(boom(proxy), on(NotFound, 1))())).toBe(proxy);
		const nameBoom = Object.defineProperty({}, 'name', {
			get() {
				throw new Error('name boom');
			},
		});
		expect(
			capsule(
				boom(nameBoom),
				otherwise(() => 'fb'),
			)(),
		).toBe('fb');
	});
});

describe('wrap-time validation', () => {
	it('rejects bad matchers with a helpful TypeError', () => {
		expect(() => on((() => true) as never, 1)).toThrow(/put custom checks in otherwise/);
		expect(() => on(invalid([]), 1)).toThrow(TypeError);
		expect(() => on(invalid([NotFound, 'x']), 1)).toThrow(TypeError);
		expect(() => on('x' as never, 1)).toThrow(TypeError);
		expect(() => on(null as never, 1)).toThrow(TypeError);
		expect(() => on(invalid({}), 1)).toThrow(/at least one key/);
		expect(() => on(invalid({ nested: { a: 1 } }), 1)).toThrow(/primitives/);
		expect(() => Reflect.apply(on, undefined, [NotFound])).toThrow(/needs what to return/);
		expect(() => on(invalid({ cause: {} }), 1)).toThrow(/at least one key/);
		expect(() => on(invalid({ cause: () => true }), 1)).toThrow(/put custom checks in otherwise/);
		expect(() => on(invalid({ cause: [] }), 1)).toThrow(TypeError);
		expect(() => on(invalid({ cause: { nested: { a: 1 } } }), 1)).toThrow(/primitives/);
		expect(() => on(invalid({ code: 'A' }), invalid({ code: 'B' }), 1)).toThrow(/or both/);
		expect(() => on(NotFound, invalid(Timeout), 1)).toThrow(/or both/);
		expect(() => on(NotFound, invalid({}), 1)).toThrow(/at least one key/);
		expect(() => Reflect.apply(on, undefined, [NotFound, { code: 'A' }, 1, 2])).toThrow(/or both/);
		for (const bad of [42, 600, [], [404, 'x'], '6xx', '4XX', 'failed', null]) {
			expect(() => on(invalid({ status: bad }), null)).toThrow(/invalid status/);
		}
	});

	it('otherwise must be a function, last, and unique; handlers must be branded', () => {
		const fb = otherwise(() => 1);
		const h = on(Error, 1);
		expect(() => otherwise(null as never)).toThrow(/takes a function/);
		// @ts-expect-error otherwise must be last
		expect(() => capsule(() => 1, fb, h)).toThrow(/last/);
		// @ts-expect-error only one otherwise
		expect(() => capsule(() => 1, fb, fb)).toThrow(/last/);
		// @ts-expect-error not a handler
		expect(() => capsule(() => 1, { test: () => true })).toThrow(TypeError);
		// @ts-expect-error not a handler
		expect(() => capsule(() => 1, null)).toThrow(/handler #0/);
		// @ts-expect-error not a function
		expect(() => capsule('nope')).toThrow(TypeError);
	});
});

describe('call semantics', () => {
	it('preserves this, name and length', () => {
		const obj = {
			base: 10,
			add: capsule(function (this: { base: number }, n: number) {
				return this.base + n;
			}),
		};
		expect(obj.add(5)).toBe(15);
		function loadUser(_id: string, _opts?: object) {
			return 1;
		}
		expect(capsule(loadUser).name).toBe('loadUser');
		expect(capsule(loadUser)).toHaveLength(loadUser.length);
	});

	it('ctx.args holds the exact call arguments', async () => {
		const seen = vi.fn();
		const fn = capsule(
			async (_id: string, _n: number): Promise<string> => Promise.reject(new NotFound()),
			on(NotFound, (_e, { args }) => {
				seen(args);
				return 'x';
			}),
		);
		await fn('a', 2);
		expect(seen).toHaveBeenCalledWith(['a', 2]);
	});

	it('a non-async fn that throws synchronously is handled synchronously', () => {
		const fn = capsule(
			(): Promise<number> => {
				throw new NotFound();
			},
			on(NotFound, 0),
		);
		expect(fn()).toBe(0);
	});

	it('custom thenables are normalized; .then called once', async () => {
		const then = vi.fn((_ok: (v: number) => void, fail: (e: unknown) => void) => {
			fail(new NotFound());
		});
		const result = capsule(() => ({ then }) as unknown as PromiseLike<number>, on(NotFound, -1))();
		expect(result).toBeInstanceOf(Promise);
		await expect(result).resolves.toBe(-1);
		expect(then).toHaveBeenCalledTimes(1);
	});

	it('nested capsules: inner rethrows, outer catches', async () => {
		const inner = capsule(reject(new Timeout()), on(NotFound, 'inner'));
		await expect(capsule(inner, on(Timeout, 'outer'))()).resolves.toBe('outer');
	});

	it('void handlers yield undefined', () => {
		expect(
			capsule(
				boom(new NotFound()),
				on(NotFound, () => {}),
			)(),
		).toBeUndefined();
	});
});

describe('throwIfNotOk / HttpStatusError', () => {
	it('throws HttpStatusError with status and response when not ok', () => {
		const response = new Response('nope', { status: 404, statusText: 'Not Found' });
		expect(() => throwIfNotOk(response)).toThrow(HttpStatusError);
		const e = thrown(() => throwIfNotOk(response)) as HttpStatusError;
		expect([e.name, e.status, e.response, e.message]).toStrictEqual([
			'HttpStatusError',
			404,
			response,
			'HTTP 404 Not Found',
		]);
	});

	it('returns the same response when ok, and supports cause', () => {
		const response = new Response('ok');
		expect(throwIfNotOk(response)).toBe(response);
		const cause = new Error('root');
		const error = new HttpStatusError(new Response(null, { status: 500 }), { cause });
		expect([error.cause, error.message]).toStrictEqual([cause, 'HTTP 500']);
	});

	it('works end to end with on({ status })', async () => {
		const fn = capsule(async () => throwIfNotOk(new Response(null, { status: 404 })), on({ status: 404 }, null));
		await expect(fn()).resolves.toBeNull();
	});
});
