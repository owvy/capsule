import { describe, expectTypeOf, it } from 'vitest';
import { capsule, on, otherwise, when, type Handler } from '../src/index.js';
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

  it('ctx.args: typed when annotated via Handler, unknown[] by default — never any', () => {
    on(NotFound, (_e, ctx) => {
      expectTypeOf(ctx.args).toEqualTypeOf<readonly unknown[]>();
    });
    const typed: Handler<string, [id: string]> = on(NotFound, (_e, { args: [id] }) => id);
    capsule(async (id: string) => id, typed);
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
