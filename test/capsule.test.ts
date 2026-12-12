import { describe, expect, it, vi } from 'vitest';
import { capsule, on, otherwise, when } from '../src/index.js';

class NotFound extends Error {}
class Timeout extends Error {}
class Child extends NotFound {}
class Coded extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`${String(status)} ${code}`);
  }
}

const boom = (value: unknown) => (): never => {
  throw value;
};
const reject = (value: unknown) => (): Promise<never> =>
  Promise.reject(value instanceof Error ? value : (value as Error));

describe('capsule — basics', () => {
  it('#1 no handlers: returns value / rethrows same error', async () => {
    expect(capsule(() => 1)()).toBe(1);
    const err = new Error('x');
    expect(() => capsule(boom(err))()).toThrow(err);
    await expect(capsule(reject(err))()).rejects.toBe(err);
  });

  it('#2 sync throw with no match is rethrown synchronously', () => {
    const err = new Timeout();
    const fn = capsule(
      boom(err),
      on(NotFound, () => null),
    );
    expect(() => fn()).toThrow(err);
  });

  it('#3 async reject with no match rejects with the same object', async () => {
    const err = new Timeout();
    await expect(
      capsule(
        reject(err),
        on(NotFound, () => null),
      )(),
    ).rejects.toBe(err);
  });

  it('#4 only the first matching handler runs', () => {
    const second = vi.fn();
    const fn = capsule(
      boom(new NotFound()),
      on(Error, () => 'first'),
      on(NotFound, second),
    );
    expect(fn()).toBe('first');
    expect(second).not.toHaveBeenCalled();
  });

  it('#5 handler return value (null) becomes the result', () => {
    expect(
      capsule(
        boom(new NotFound()),
        on(NotFound, () => null),
      )(),
    ).toBeNull();
  });

  it('#6 async handler result is awaited', async () => {
    const fn = capsule(
      reject(new NotFound()),
      on(NotFound, () => Promise.resolve('cached')),
    );
    await expect(fn()).resolves.toBe('cached');
  });

  it('#7 handler throwing translates the error and stops matching', () => {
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
  });

  it('#8 async handler rejection propagates', async () => {
    const translated = new Error('translated');
    const fn = capsule(
      reject(new NotFound()),
      on(NotFound, () => Promise.reject(translated)),
    );
    await expect(fn()).rejects.toBe(translated);
  });
});

describe('capsule — non-Error throwables', () => {
  it('#9 thrown string skips on(Error) and reaches otherwise raw', () => {
    const fallback = vi.fn(() => 'fb');
    const fn = capsule(
      boom('boom'),
      on(Error, () => 'error'),
      otherwise(fallback),
    );
    expect(fn()).toBe('fb');
    expect(fallback).toHaveBeenCalledWith('boom', { args: [] });
  });

  it('#10 null / undefined only match predicates and otherwise', () => {
    for (const value of [null, undefined]) {
      const shape = capsule(
        boom(value),
        when({ code: 'X' }, () => 'shape'),
      );
      expect(() => shape()).toThrow();
      const pred = capsule(
        boom(value),
        when(
          (e) => e == null,
          () => 'pred',
        ),
      );
      expect(pred()).toBe('pred');
      expect(
        capsule(
          boom(value),
          otherwise(() => 'fb'),
        )(),
      ).toBe('fb');
    }
  });
});

describe('on()', () => {
  it('#11 array of classes matches either', () => {
    const h = on([NotFound, Timeout], (e) => e.constructor.name);
    expect(capsule(boom(new Timeout()), h)()).toBe('Timeout');
    expect(capsule(boom(new NotFound()), h)()).toBe('NotFound');
  });

  it('#12 where object: all keys must match with Object.is', () => {
    const fn = (err: Coded) =>
      capsule(
        boom(err),
        on(Coded, { status: 404, code: 'X' }, () => 'hit'),
      );
    expect(fn(new Coded(404, 'X'))()).toBe('hit');
    expect(() => fn(new Coded(404, 'Y'))()).toThrow(Coded);

    class N extends Error {
      value = Number.NaN;
      zero = -0;
    }
    expect(
      capsule(
        boom(new N()),
        on(N, { value: Number.NaN }, () => 'nan'),
      )(),
    ).toBe('nan');
    expect(() =>
      capsule(
        boom(new N()),
        on(N, { zero: 0 }, () => 'zero'),
      )(),
    ).toThrow(N);
  });

  it('where predicate refines', () => {
    const h = on(
      Coded,
      (e) => e.status >= 500,
      () => 'server',
    );
    expect(capsule(boom(new Coded(503, 'X')), h)()).toBe('server');
    expect(() => capsule(boom(new Coded(400, 'X')), h)()).toThrow(Coded);
  });

  it('#13 subclass matches parent class', () => {
    expect(
      capsule(
        boom(new Child()),
        on(NotFound, () => 'parent'),
      )(),
    ).toBe('parent');
  });

  it('#14 cross-realm-like object is not an instanceof match', async () => {
    const { runInNewContext } = await import('node:vm');
    const foreign = runInNewContext('new Error("foreign")') as unknown;
    expect(() =>
      capsule(
        boom(foreign),
        on(Error, () => 'hit'),
      )(),
    ).toThrow();
    expect(
      capsule(
        boom(foreign),
        when({ message: 'foreign' }, () => 'shape'),
      )(),
    ).toBe('shape');
  });

  it('rejects invalid arguments at construction', () => {
    expect(() => on([], () => 1)).toThrow(TypeError);
    expect(() => on('x' as never, () => 1)).toThrow(TypeError);
    expect(() => on(Error, {}, () => 1)).toThrow(TypeError);
    expect(() => on(Error, 'nope' as never)).toThrow(TypeError);
  });
});

describe('shapes', () => {
  it('matches symbol keys and requires every key to be present', () => {
    const tag = Symbol('tag');
    const tagged = Object.assign(new Error('x'), { [tag]: 1, code: 'A' });
    expect(
      capsule(
        boom(tagged),
        when({ [tag]: 1 }, () => 'sym'),
      )(),
    ).toBe('sym');
    const untagged = Object.assign(new Error('x'), { code: 'A' });
    expect(() =>
      capsule(
        boom(untagged),
        when({ [tag]: 1, code: 'A' }, () => 'sym'),
      )(),
    ).toThrow(untagged);
  });

  it('an undefined value only matches a present key, not every error', () => {
    const bug = new TypeError('bug');
    expect(() =>
      capsule(
        boom(bug),
        when({ code: undefined }, () => 'swallowed'),
      )(),
    ).toThrow(bug);
    const explicit = Object.assign(new Error('x'), { code: undefined });
    expect(
      capsule(
        boom(explicit),
        when({ code: undefined }, () => 'ok'),
      )(),
    ).toBe('ok');
  });

  it('inherited properties (e.g. name on the prototype) match', () => {
    class Named extends Error {}
    Named.prototype.name = 'Named';
    expect(
      capsule(
        boom(new Named()),
        when({ name: 'Named' }, () => 'hit'),
      )(),
    ).toBe('hit');
  });
});

describe('AbortError passthrough', () => {
  it('otherwise never receives TimeoutError', async () => {
    const fallback = vi.fn();
    const fn = capsule(
      () => Promise.reject(new DOMException('timed out', 'TimeoutError')),
      otherwise(fallback),
    );
    await expect(fn()).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(fallback).not.toHaveBeenCalled();
  });

  it('#15 otherwise never receives AbortError', async () => {
    const fallback = vi.fn();
    const signal = AbortSignal.abort();
    const fn = capsule(() => Promise.reject(signal.reason as Error), otherwise(fallback));
    await expect(fn()).rejects.toMatchObject({ name: 'AbortError' });
    expect(fallback).not.toHaveBeenCalled();
  });

  it('#16 explicit matchers can still catch AbortError', async () => {
    const signal = AbortSignal.abort();
    const fn = capsule(
      () => Promise.reject(signal.reason as Error),
      when({ name: 'AbortError' }, () => 'cancelled'),
      otherwise(() => 'never'),
    );
    await expect(fn()).resolves.toBe('cancelled');
  });
});

describe('wrap-time validation', () => {
  it('#17 otherwise must be last and unique; handlers must be branded', () => {
    const fb = otherwise(() => 1);
    const h = on(Error, () => 1);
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
    expect(() => when({}, () => 1)).toThrow(/at least one key/);
    expect(() => when(42 as never, () => 1)).toThrow(TypeError);
    expect(() => otherwise('x' as never)).toThrow(TypeError);
  });
});

describe('call semantics', () => {
  it('#18 preserves this', () => {
    const obj = {
      base: 10,
      add: capsule(function (this: { base: number }, n: number) {
        return this.base + n;
      }),
    };
    expect(obj.add(5)).toBe(15);
  });

  it('#19 ctx.args holds the exact call arguments', async () => {
    const seen = vi.fn();
    const fn = capsule(
      async (_id: string, _n: number): Promise<string> => Promise.reject(new NotFound()),
      on(NotFound, (_e, ctx) => {
        seen(ctx.args);
        return 'x';
      }),
    );
    await fn('a', 2);
    expect(seen).toHaveBeenCalledWith(['a', 2]);
  });

  it('#20 non-async fn throwing synchronously is handled synchronously', () => {
    const fn = capsule(
      (): Promise<number> => {
        throw new NotFound();
      },
      on(NotFound, () => 0),
    );
    expect(fn()).toBe(0);
  });

  it('#21 custom thenables are normalized; .then called once', async () => {
    const then = vi.fn((_ok: (v: number) => void, fail: (e: unknown) => void) => {
      fail(new NotFound());
    });
    const fn = capsule(
      () => ({ then }) as unknown as PromiseLike<number>,
      on(NotFound, () => -1),
    );
    const result = fn();
    expect(result).toBeInstanceOf(Promise);
    await expect(result).resolves.toBe(-1);
    expect(then).toHaveBeenCalledTimes(1);
  });

  it('#22 nested capsules: inner rethrows, outer catches', async () => {
    const inner = capsule(
      reject(new Timeout()),
      on(NotFound, () => 'inner'),
    );
    const outer = capsule(
      inner,
      on(Timeout, () => 'outer'),
    );
    await expect(outer()).resolves.toBe('outer');
  });

  it('#24 a throwing matcher counts as no match; the original error survives', () => {
    const original = new NotFound();
    const fn = capsule(
      boom(original),
      when(
        () => {
          throw new Error('predicate bug');
        },
        () => 'never',
      ),
    );
    expect(() => fn()).toThrow(original);

    const withFallback = capsule(
      boom(original),
      when(
        () => {
          throw new Error('predicate bug');
        },
        () => 'never',
      ),
      otherwise(() => 'fallback'),
    );
    expect(withFallback()).toBe('fallback');
  });

  it('throwing getters and revoked proxies do not replace the error', () => {
    expect.assertions(4);
    const getterBoom = Object.defineProperty({}, 'code', {
      get() {
        throw new Error('getter boom');
      },
    });
    expect(() =>
      capsule(
        boom(getterBoom),
        when({ code: 'X' }, () => 1),
      )(),
    ).toThrow(expect.objectContaining({}) as Error);
    try {
      capsule(
        boom(getterBoom),
        when({ code: 'X' }, () => 1),
      )();
    } catch (e) {
      expect(e).toBe(getterBoom);
    }

    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    try {
      capsule(
        boom(proxy),
        on(NotFound, () => 1),
      )();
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

  it('#27 void handler yields undefined', () => {
    expect(
      capsule(
        boom(new NotFound()),
        on(NotFound, () => {}),
      )(),
    ).toBeUndefined();
  });

  it('#28 keeps name and length', () => {
    function loadUser(_id: string, _opts?: object) {
      return 1;
    }
    const wrapped = capsule(loadUser);
    expect(wrapped.name).toBe('loadUser');
    expect(wrapped.length).toBe(loadUser.length);
  });

  it('passes successful values through untouched (sync and async)', async () => {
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
