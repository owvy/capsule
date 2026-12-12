import { describe, expectTypeOf, it } from 'vitest';
import { capsule, on, otherwise, when } from '../src/index.js';
import { status, type StatusPattern } from '../src/http.js';

class NotFound extends Error {
  readonly kind = 'not-found' as const;
}
class HttpError extends Error {
  constructor(readonly status: number) {
    super();
  }
}
type User = { id: string };

describe('return type inference', () => {
  it('async: original | fallbacks, awaited', () => {
    const fn = capsule(
      async (id: string): Promise<User> => ({ id }),
      on(NotFound, () => null),
      on(HttpError, async () => 'cached' as const),
    );
    expectTypeOf(fn).parameters.toEqualTypeOf<[id: string]>();
    expectTypeOf(fn).returns.toEqualTypeOf<Promise<User | null | 'cached'>>();
  });

  it('sync stays sync', () => {
    const fn = capsule(
      (n: number) => n * 2,
      on(NotFound, () => 'nf' as const),
    );
    expectTypeOf(fn).returns.toEqualTypeOf<number | 'nf'>();
  });

  it('throw-only handlers contribute nothing', () => {
    const fn = capsule(
      (): number => 1,
      on(NotFound, () => {
        throw new Error('translated');
      }),
    );
    expectTypeOf(fn).returns.toEqualTypeOf<number>();
  });

  it('#27 void handlers contribute undefined', () => {
    const fn = capsule(
      (): number => 1,
      on(NotFound, () => {}),
    );
    expectTypeOf(fn).returns.toEqualTypeOf<number | undefined>();
  });

  it('no handlers: unchanged signature', () => {
    const fn = capsule(async (a: string, b?: number) => a + String(b));
    expectTypeOf(fn).parameters.toEqualTypeOf<[a: string, b?: number | undefined]>();
    expectTypeOf(fn).returns.toEqualTypeOf<Promise<string>>();
  });

  it('any-returning fn → unknown; any-returning handler → unknown (no any leaks)', () => {
    const parse = capsule(
      (s: string) => JSON.parse(s),
      on(SyntaxError, () => null),
    );
    expectTypeOf(parse).returns.toEqualTypeOf<unknown>();
    const json = capsule(
      async (): Promise<User> => ({ id: '1' }),
      on(NotFound, async () => (await fetch('/x')).json()),
    );
    expectTypeOf(json).returns.toEqualTypeOf<Promise<unknown>>();
  });

  it('never-returning fn → just the fallbacks, sync', () => {
    const fn = capsule(
      (): never => {
        throw new NotFound();
      },
      on(NotFound, () => 1 as const),
    );
    expectTypeOf(fn).returns.toEqualTypeOf<1>();
  });

  it('T | Promise<T> distributes per member', () => {
    const fn = capsule(
      (x: boolean) => (x ? (1 as const) : Promise.resolve(2)),
      on(NotFound, () => 'nf' as const),
    );
    expectTypeOf(fn).returns.toEqualTypeOf<1 | 'nf' | Promise<number | 'nf'>>();
  });

  it('async handler returning void → undefined', () => {
    const fn = capsule(
      async (): Promise<number> => 1,
      on(NotFound, async () => {}),
    );
    expectTypeOf(fn).returns.toEqualTypeOf<Promise<number | undefined>>();
  });

  it('more than 6 handlers still works (variadic)', () => {
    const fn = capsule(
      (): number => 1,
      on(NotFound, () => 1 as const),
      on(NotFound, () => 2 as const),
      on(NotFound, () => 3 as const),
      on(NotFound, () => 4 as const),
      on(NotFound, () => 5 as const),
      on(NotFound, () => 6 as const),
      otherwise(() => 7 as const),
    );
    expectTypeOf(fn).returns.toEqualTypeOf<number>();
  });

  it('otherwise contributes its return', () => {
    const fn = capsule(
      (): number => 1,
      otherwise(() => 'x' as const),
    );
    expectTypeOf(fn).returns.toEqualTypeOf<number | 'x'>();
  });

  it('shared policy arrays spread', () => {
    const policy = [on(NotFound, () => null), status('5xx', () => 0 as const)] as const;
    const fn = capsule(async (): Promise<string> => 'ok', ...policy);
    expectTypeOf(fn).returns.toEqualTypeOf<Promise<string | null | 0>>();
  });
});

describe('error parameter typing', () => {
  it('on(Class) gives the instance, not the class (v1 bug)', () => {
    on(NotFound, (e) => {
      expectTypeOf(e).toEqualTypeOf<NotFound>();
      expectTypeOf(e.kind).toEqualTypeOf<'not-found'>();
    });
  });

  it('#11 on([A, B]) gives A | B', () => {
    on([NotFound, HttpError], (e) => {
      expectTypeOf(e).toEqualTypeOf<NotFound | HttpError>();
    });
  });

  it('on(Class, where) checks keys against the instance and narrows', () => {
    on(HttpError, { status: 404 }, (e) => {
      expectTypeOf(e.status).toEqualTypeOf<404>();
    });
    // @ts-expect-error unknown key
    on(HttpError, { nope: 1 }, () => null);
    // @ts-expect-error wrong value type
    on(HttpError, { status: '404' }, () => null);
    class WithResponse extends Error {
      response = { status: 1 };
    }
    // @ts-expect-error object values are compared by identity, so they are not allowed
    on(WithResponse, { response: { status: 1 } }, () => null);
    on(
      HttpError,
      (e) => e.status > 499,
      (e) => {
        expectTypeOf(e).toEqualTypeOf<HttpError>();
      },
    );
  });

  it('when(guard) narrows; when(shape) types the shape; when(predicate) is unknown', () => {
    when(
      (e): e is NotFound => e instanceof NotFound,
      (e) => expectTypeOf(e).toEqualTypeOf<NotFound>(),
    );
    when({ code: 'ECONNRESET' }, (e) => expectTypeOf(e.code).toEqualTypeOf<'ECONNRESET'>());
    when(
      (e) => String(e).length > 3,
      (e) => expectTypeOf(e).toEqualTypeOf<unknown>(),
    );
  });

  it('otherwise receives unknown', () => {
    otherwise((e) => expectTypeOf(e).toEqualTypeOf<unknown>());
  });

  it('status ctx has status: number', () => {
    status(404, (_e, ctx) => expectTypeOf(ctx.status).toEqualTypeOf<number>());
    expectTypeOf<'5xx'>().toExtend<StatusPattern>();
    // @ts-expect-error not a status class
    status('6xx', () => null);
  });
});

describe('handler list rules (#17)', () => {
  it('otherwise must be last and unique', () => {
    const fb = otherwise(() => 1);
    const h = on(Error, () => 1);
    // @ts-expect-error otherwise not last
    capsule(() => 1, fb, h);
    // @ts-expect-error two otherwise
    capsule(() => 1, fb, fb);
    // @ts-expect-error plain objects are not handlers
    capsule(() => 1, { test: () => true, run: () => 1 });
  });
});

describe('this and args (#18, #19)', () => {
  it('preserves this type', () => {
    const m = capsule(function (this: { base: number }, n: number) {
      return this.base + n;
    });
    expectTypeOf(m).thisParameter.toEqualTypeOf<{ base: number }>();
  });

  it('ctx.args is inferred from the function for inline handlers (up to 6)', () => {
    capsule(
      async (id: string, n: number) => id + String(n),
      on(NotFound, (_e, ctx) => {
        expectTypeOf(ctx.args).toEqualTypeOf<[id: string, n: number]>();
        return null;
      }),
      status(404, (_e, { args: [id] }) => expectTypeOf(id).toEqualTypeOf<string>()),
      otherwise((_e, { args: [, n] }) => n),
    );
  });

  it('pre-built handlers with other arg types are rejected', () => {
    const numeric = on<typeof NotFound, number, [n: number]>(NotFound, (_e, c) => c.args[0]);
    // @ts-expect-error handler expecting numeric args does not fit a string-arg function
    capsule(async (id: string) => id, numeric);
  });

  it('#29 generics are erased (TS limitation) and stay sync', () => {
    const fn = capsule(<T>(x: T): T => x);
    expectTypeOf(fn).returns.toEqualTypeOf<unknown>();
  });

  it('custom PromiseLike resolves to a Promise', () => {
    const fn = capsule(
      (): PromiseLike<number> => Promise.resolve(1),
      on(NotFound, () => 'x' as const),
    );
    expectTypeOf(fn).returns.toEqualTypeOf<Promise<number | 'x'>>();
  });
});
