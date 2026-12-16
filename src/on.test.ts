import { describe, expect, it } from 'vitest';

import { capsule, on } from './index.js';
import { boom, Child, NotFound, thrown, Timeout } from './test/fixtures.js';

describe('on(Class)', () => {
	it('matches instances and subclasses', () => {
		expect(capsule(boom(new Child()), on(NotFound, 'parent'))()).toBe('parent');
	});

	it('passes only ctx.args to a class handler (no status)', () => {
		expect(
			capsule(
				boom(new NotFound()),
				on(NotFound, (_e, ctx) => ctx),
			)(),
		).toStrictEqual({ args: [] });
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

	it('matches a thrown function that has the shape', () => {
		const error = Object.assign(() => 0, { code: 'E' });
		expect(capsule(boom(error), on({ code: 'E' }, 'hit'))()).toBe('hit');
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
