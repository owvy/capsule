import { describe, expect, it, vi } from 'vitest';
import { HttpStatusError, throwIfNotOk, capsule, on, otherwise } from '../src/index.js';

class NotFound extends Error {}
class Timeout extends Error {}
class Child extends NotFound {}

const boom = (value: unknown) => (): never => {
  throw value;
};
const reject = (value: unknown) => (): Promise<never> => Promise.reject(value);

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
    expect(() => capsule(boom(foreign), on(Error, 'hit'))()).toThrow();
    expect(capsule(boom(foreign), on({ message: 'foreign' }, 'shape'))()).toBe('shape');
  });
});

describe('on(shape)', () => {
  it('all keys must be present and equal (Object.is)', () => {
    const coded = Object.assign(new Error('x'), { code: 'A', retry: true });
    expect(capsule(boom(coded), on({ code: 'A', retry: true }, 'hit'))()).toBe('hit');
    expect(() => capsule(boom(coded), on({ code: 'A', retry: false }, 'hit'))()).toThrow(coded);
    const nan = Object.assign(new Error('x'), { value: Number.NaN, zero: -0 });
    expect(capsule(boom(nan), on({ value: Number.NaN }, 'nan'))()).toBe('nan');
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
      expect(() => capsule(boom(value), on({ code: 'X' }, 'shape'))()).toThrow();
    }
  });
});

describe('on({ status })', () => {
  const statusOf = (error: unknown, status: unknown): unknown =>
    capsule(
      boom(error),
      on({ status } as { status: 404 }, (_e, ctx) => ctx.status),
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
    expect(() => statusOf({ status: 404 }, '5xx')).toThrow();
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
    for (const error of errors) expect(() => statusOf(error, '4xx')).toThrow();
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
        if (e instanceof Error && e.message.includes('quota')) return 'quota';
        throw e;
      }),
    );
    expect(fn()).toBe('quota');
  });

  it('never receives AbortError or TimeoutError; explicit on() can', async () => {
    const fallback = vi.fn();
    const abort = AbortSignal.abort().reason as Error;
    const timeout = new DOMException('t', 'TimeoutError');
    await expect(capsule(reject(abort), otherwise(fallback))()).rejects.toBe(abort);
    await expect(capsule(reject(timeout), otherwise(fallback))()).rejects.toBe(timeout);
    expect(fallback).not.toHaveBeenCalled();
    const cancellable = capsule(
      reject(abort),
      on({ name: 'AbortError' }, 'cancelled'),
      otherwise(fallback),
    );
    await expect(cancellable()).resolves.toBe('cancelled');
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
    try {
      capsule(boom(getterBoom), on({ code: 'X' }, 1))();
    } catch (e) {
      expect(e).toBe(getterBoom);
    }
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    try {
      capsule(boom(proxy), on(NotFound, 1))();
    } catch (e) {
      expect(e).toBe(proxy);
    }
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
    expect(() => on([] as never, 1)).toThrow(TypeError);
    expect(() => on([NotFound, 'x'] as never, 1)).toThrow(TypeError);
    expect(() => on('x' as never, 1)).toThrow(TypeError);
    expect(() => on(null as never, 1)).toThrow(TypeError);
    expect(() => on({} as never, 1)).toThrow(/at least one key/);
    expect(() => on({ nested: { a: 1 } } as never, 1)).toThrow(/primitives/);
    for (const bad of [42, 600, [], [404, 'x'], '6xx', '4XX', 'failed', null]) {
      expect(() => on({ status: bad } as never, null)).toThrow(/invalid status/);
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
    expect(capsule(loadUser).length).toBe(loadUser.length);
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
    try {
      throwIfNotOk(response);
    } catch (error) {
      const e = error as HttpStatusError;
      expect([e.name, e.status, e.response, e.message]).toEqual([
        'HttpStatusError',
        404,
        response,
        'HTTP 404 Not Found',
      ]);
    }
  });

  it('returns the same response when ok, and supports cause', () => {
    const response = new Response('ok');
    expect(throwIfNotOk(response)).toBe(response);
    const cause = new Error('root');
    const error = new HttpStatusError(new Response(null, { status: 500 }), { cause });
    expect([error.cause, error.message]).toEqual([cause, 'HTTP 500']);
  });

  it('works end to end with on({ status })', async () => {
    const fn = capsule(
      async () => throwIfNotOk(new Response(null, { status: 404 })),
      on({ status: 404 }, null),
    );
    await expect(fn()).resolves.toBeNull();
  });
});
