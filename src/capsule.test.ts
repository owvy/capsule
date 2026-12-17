import { describe, expect, it, vi } from 'vitest';

import { capsule, on, otherwise } from './index.js';
import { boom, invalid, NotFound, reject, thrown, Timeout } from './test/fixtures.js';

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

	it('an async handler on a sync function returns its promise (as the types say)', async () => {
		const result = capsule(
			boom(new NotFound()),
			on(NotFound, async () => 'late'),
		)();
		expect(result).toBeInstanceOf(Promise);
		await expect(result).resolves.toBe('late');
	});

	it('async handler results are awaited', async () => {
		const fn = capsule(
			reject(new NotFound()),
			on(NotFound, () => Promise.resolve('cached')),
		);
		await expect(fn()).resolves.toBe('cached');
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
		// An object with a `prototype` key is a shape, not a class.
		expect(() => on(invalid({ prototype: {} }), 1)).toThrow(/primitives/);
		expect(() => on(invalid({ code: 'A' }), invalid({ code: 'B' }), 1)).toThrow(/or a class and a shape/);
		expect(() => on(NotFound, invalid(Timeout), 1)).toThrow(/or a class and a shape/);
		expect(() => on(NotFound, invalid({}), 1)).toThrow(/at least one key/);
		expect(() => on(invalid([[NotFound]]), 1)).toThrow(/or a class and a shape/);
		expect(() => on(invalid([NotFound, [Timeout]]), 1)).toThrow(/or a class and a shape/);
		expect(() => on(invalid([]), invalid({ code: 'A' }), 1)).toThrow(/or a class and a shape/);
		expect(() => on(invalid([NotFound, {}]), 1)).toThrow(/at least one key/);
		expect(() => on(invalid([NotFound, { nested: { a: 1 } }]), 1)).toThrow(/primitives/);
		expect(() => on(NotFound, invalid([Timeout, { code: 'A' }]), 1)).toThrow(/or a class and a shape/);
		expect(() => on(invalid([NotFound, { code: 'A' }]), invalid({ code: 'B' }), 1)).toThrow(/or a class and a shape/);
		expect(() => Reflect.apply(on, undefined, [NotFound, { code: 'A' }, 1, 2])).toThrow(/or a class and a shape/);
		for (const bad of [42, 600, [], [404, 'x'], ['5xx'], '6xx', '4XX', 'x5xx', '5xxx', 'failed', null]) {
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
		expect(() => capsule('nope')).toThrow(/first argument must be a function/);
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
		// Like a real function's, name and length stay configurable (bundlers and decorators redefine them).
		for (const key of ['name', 'length']) {
			expect(Object.getOwnPropertyDescriptor(capsule(loadUser), key)).toMatchObject({ configurable: true });
		}
	});

	it('accepts handlers built by the other module format (ESM and CJS in one process)', () => {
		const { run, test } = on(NotFound, 'nf');
		const twin = { [Symbol.for('@owvy/capsule/handler')]: 'handler', run, test };
		expect(capsule(boom(new NotFound()), invalid(twin))()).toBe('nf');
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
