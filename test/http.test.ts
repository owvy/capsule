import { describe, expect, it } from 'vitest';
import { capsule } from '../src/index.js';
import { HttpStatusError, assertOk, getStatus, status } from '../src/http.js';

const boom = (value: unknown) => (): never => {
  throw value;
};

describe('getStatus', () => {
  it('reads status, statusCode and response.status', () => {
    expect(getStatus({ status: 404 })).toBe(404);
    expect(getStatus({ statusCode: 502 })).toBe(502);
    expect(getStatus({ response: { status: 503 } })).toBe(503);
    expect(getStatus({ status: 'x', statusCode: 418 })).toBe(418);
  });

  it('#25 ignores non-integers, out-of-range values and primitives', () => {
    expect(getStatus({ status: 404.5 })).toBeUndefined();
    expect(getStatus({ status: 99 })).toBeUndefined();
    expect(getStatus({ status: 600 })).toBeUndefined();
    expect(getStatus({ status: '404' })).toBeUndefined();
    expect(getStatus({ response: null })).toBeUndefined();
    expect(getStatus(null)).toBeUndefined();
    expect(getStatus('404')).toBeUndefined();
  });
});

describe('status()', () => {
  it('#25 matches exact codes, lists and classes across error shapes', () => {
    const handled = (error: unknown) =>
      capsule(
        boom(error),
        status('5xx', (_e, { status: code }) => code),
      )();
    expect(handled({ response: { status: 503 } })).toBe(503);
    expect(handled({ statusCode: 502 })).toBe(502);
    expect(handled(new HttpStatusError(new Response(null, { status: 500 })))).toBe(500);
    expect(() => handled({ status: 404 })).toThrow();

    expect(
      capsule(
        boom({ status: 404 }),
        status(404, () => null),
      )(),
    ).toBeNull();
    expect(
      capsule(
        boom({ status: 409 }),
        status([404, 409], () => 'list'),
      )(),
    ).toBe('list');
    expect(() =>
      capsule(
        boom(new Error('no status')),
        status(404, () => null),
      )(),
    ).toThrow();
  });

  it('passes args through ctx', () => {
    const fn = capsule(
      (_id: string): number => {
        throw { status: 404 };
      },
      status(404, (_e, ctx) => ctx.args),
    );
    expect(fn('abc')).toEqual(['abc']);
  });

  it('rejects invalid patterns and handlers', () => {
    for (const bad of [42, 600, [], [404, 'x'], '6xx', '4XX', 'xx', null]) {
      expect(() => status(bad as never, () => null)).toThrow(TypeError);
    }
    expect(() => status(404, 'nope' as never)).toThrow(TypeError);
  });
});

describe('assertOk / HttpStatusError', () => {
  it('#26 throws HttpStatusError with status and response when not ok', () => {
    const response = new Response('nope', { status: 404, statusText: 'Not Found' });
    try {
      assertOk(response);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(HttpStatusError);
      const e = error as HttpStatusError;
      expect(e.name).toBe('HttpStatusError');
      expect(e.status).toBe(404);
      expect(e.response).toBe(response);
      expect(e.message).toBe('HTTP 404 Not Found');
    }
  });

  it('returns the same response when ok', () => {
    const response = new Response('ok');
    expect(assertOk(response)).toBe(response);
  });

  it('supports cause', () => {
    const cause = new Error('root');
    const error = new HttpStatusError(new Response(null, { status: 500 }), { cause });
    expect(error.cause).toBe(cause);
    expect(error.message).toBe('HTTP 500');
  });
});
