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

describe('on([...]) with classes and shapes mixed', () => {
	const noAnswer = on([TypeError, { name: 'TimeoutError' }, { name: 'AbortError' }], 'no answer');

	it('matches any item of the list', () => {
		expect(capsule(boom(new TypeError('fetch failed')), noAnswer)()).toBe('no answer');
		expect(capsule(boom(new DOMException('slow', 'TimeoutError')), noAnswer)()).toBe('no answer');
		expect(capsule(boom(new DOMException('stop', 'AbortError')), noAnswer)()).toBe('no answer');
		const other = new RangeError('bug');
		expect(thrown(() => capsule(boom(other), noAnswer)())).toBe(other);
	});

	it('passes only ctx.args, even with a status shape in the list', () => {
		const h = on([NotFound, { status: 404 }], (_e, ctx) => ctx);
		expect(capsule(boom(Object.assign(new Error(), { status: 404 })), h)()).toStrictEqual({ args: [] });
	});

	it('works in cause too', () => {
		const h = on({ cause: [NotFound, { code: 'ECONNREFUSED' }] }, 'hit');
		expect(capsule(boom(new Error('x', { cause: new NotFound() })), h)()).toBe('hit');
		expect(capsule(boom(new Error('x', { cause: Object.assign(new Error(), { code: 'ECONNREFUSED' }) })), h)()).toBe(
			'hit',
		);
		const miss = new Error('x', { cause: new Timeout() });
		expect(thrown(() => capsule(boom(miss), h)())).toBe(miss);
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
		const notWrapped = new Error('outer', { cause: new Timeout() });
		expect(thrown(() => capsule(boom(notWrapped), on({ cause: NotFound }, 'nf'))())).toBe(notWrapped);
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
