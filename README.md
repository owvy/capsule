# capsule

**One tiny wrapper for error handling in TypeScript.**
Wrap a function and say which errors you handle and what to return instead. Everything else rethrows untouched, and the fallbacks are typed. Zero dependencies, about 1 kB.

```ts
import { capsule, on, throwIfNotOk } from '@owvy/capsule';

const getUser = capsule(
  async (id: string) => parseUser(await throwIfNotOk(await fetch(`/users/${id}`)).json()),
  on({ status: 404 }, null), // fallback value
  on(SchemaError, (e) => {
    throw new ValidationError('Invalid user payload', { cause: e }); // translate
  }),
);

const user = await getUser('42'); // User | null, fully inferred
```

## Cheat sheet

```ts
capsule(fn, ...handlers); // same signature as fn; sync stays sync, async stays async

on(NotFoundError, null); // a class        → instanceof
on([Timeout, Offline], () => cached); // several classes
on([TypeError, { name: 'TimeoutError' }], 'offline'); // any of: classes and shapes mixed
on({ code: 'ECONNRESET' }, retry); // a shape        → every key present and equal
on({ status: 404 }, null); // HTTP: 404, [404, 409] or '5xx'
on(ApiError, { status: 404 }, null); // a class AND a shape: only ApiError's 404
on(TypeError, { cause: { code: 'ECONNREFUSED' } }, null); // cause: matched one level down

otherwise((e) => {
  log(e);
  throw e;
}); // the rest. Custom checks go here.

throwIfNotOk(await fetch(url)); // fetch doesn't throw on 4xx/5xx; this does
```

The second argument of `on` is **the value to return**, or **a function** `(error, ctx) => value`. Throw inside the function to translate the error. `ctx.args` holds the original call arguments, typed. For `status` shapes, `ctx.status` holds the matched code.

That's the whole API.

### Do I need `throwIfNotOk`?

Only with plain `fetch`. **`fetch` doesn't throw on 404 or 500**: it returns a response with `ok: false`. capsule only sees thrown errors, so `throwIfNotOk` turns a bad response into a `HttpStatusError` that `on({ status })` can match. Clients like axios, ky, ofetch and got already throw errors that carry a status, so `on({ status })` works with them directly.

The error keeps the response as `e.response`, with its body unread, so a handler can still read it (`await e.response.json()`). In Node, a large unread body, such as an HTML error page, keeps its connection busy until garbage collection, so each such error opens a new connection. If your API sends big error pages, read or cancel the body in the handler.

That's half of what goes wrong with `fetch`. The other half is **no answer at all** (offline, refused, timed out), where fetch throws a `TypeError` (its message differs per runtime) or a `TimeoutError`. See the [no-answer recipe](#recipes) below.

## Install

```sh
npm install @owvy/capsule
```

ESM and CJS, with types for both. Node ≥ 22 or any modern runtime (Bun, Deno, browsers). TypeScript ≥ 5.4 with `moduleResolution` set to `node16`, `nodenext` or `bundler`.

## Rules

1. **Handlers run in order and the first match wins.**
2. **Unmatched errors rethrow unchanged.** It's the same object, with no wrapping, so bugs never vanish.
3. **`on` takes data, never logic:** a class, a shape, or a list of classes and shapes (any of them matches). Passing a predicate is a compile error and a `TypeError`. Put custom checks in `otherwise`.
4. **Class and shape together:** `on(Class, shape, then)` matches only when both do. Use it when other errors could share the shape, for example a 404 from another client. Don't drop `then`: with two arguments, `on(ApiError, { status: 404 })` means "return the object `{ status: 404 }` for **every** `ApiError`".
5. **Shapes:** every key must be present on the error and equal by `Object.is`. Symbol keys and inherited properties count, and values must be primitives, with two reserved keys. `status` is for HTTP: it reads `status`, `statusCode` or `response.status` (fetch wrappers, axios, ky), so it matches **any** client's error with that code. `cause` takes what `on` takes (classes, a shape, or a mixed list) and matches it against `error.cause`, at any depth: `{ cause: { cause: { code: 'X' } } }`.
6. **`otherwise`** takes a function, must be last, and appears at most once. It **never receives `AbortError`**, so cancellation keeps propagating. To handle it, match it explicitly: `on({ name: 'AbortError' }, …)`. A `TimeoutError` (from `AbortSignal.timeout`) is a failure, not a cancellation, so it does reach `otherwise`.
7. **Types:** the return type is `original | fallbacks`. A literal stays as written (`on(X, 'offline')` adds `'offline'`, no `as const`). A `void` handler adds `undefined`. `any` never leaks; it becomes `unknown`.
8. **Invalid setup fails at wrap time**, not at call time.
9. **Sync or async is decided by what `fn` returns.** Two caveats:
   - Pass `async` functions. A non-async function that throws _before_ returning its promise is handled synchronously.
   - Returned thenables become native Promises, so lazy query builders run immediately. Wrap the function that `await`s them instead.
10. A matcher that hits a throwing getter or a revoked Proxy counts as "no match". `this`, `name` and `length` are preserved. There is no global state and nothing happens on import.

## Recipes

Each one is a type-checked file in [`examples/`](./examples).

**Reuse handlers.** They're just values:

```ts
export const notFoundIsNull = on({ status: 404 }, null);
export const logAndRethrow = otherwise((error, { args }) => {
  logger.error('Unhandled error at boundary', { error, args });
  throw error;
});

export const getInvoice = capsule(async (id: string) => loadInvoice(id), notFoundIsNull, logAndRethrow);
```

**Translate infrastructure errors into domain errors:**

```ts
export const createUser = capsule(
  async (user: User) => db.insertUser(user),
  on({ code: '23505' }, (e, { args: [user] }) => {
    throw new ConflictError(`User ${user.email} already exists`, { cause: e });
  }),
);
```

**fetch that gets no answer.** One class for offline, refused, dropped and timed out, so callers say `on(NoAnswer, …)`:

```ts
export class NoAnswer extends Error {
  override readonly name = 'NoAnswer';
}
const noAnswer = (error: unknown): never => {
  throw new NoAnswer('The request got no answer', { cause: error });
};

const send = capsule(
  async (request: Request) => fetch(request),
  // fetch's network failure (the message differs per runtime), or AbortSignal.timeout ran out
  on([TypeError, { name: 'TimeoutError' }], noAnswer),
);

// new Request() runs outside the capsule, so a bad URL or header stays a bug, not "no answer".
export const fetchAnswer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
  send(new Request(input, init));
```

The [full recipe](examples/fetch-network.ts) also reads the body (`readJson`), where the connection can still drop.

**Custom checks live in `otherwise`:**

```ts
export const searchProducts = capsule(
  search,
  on({ name: 'AbortError' }, 'cancelled'),
  otherwise((e) => {
    if (e instanceof Error && e.message.includes('rate limit')) return [];
    throw e;
  }),
);
```

## When not to use capsule

| You want                                               | Use                           |
| ------------------------------------------------------ | ----------------------------- |
| Errors as typed values, `andThen` chains               | `neverthrow`, `better-result` |
| Exhaustive handling of tagged errors, an effect system | `Effect` (`catchTag`)         |
| General pattern matching                               | `ts-pattern`                  |
| One best-effort call you don't reuse                   | `await x.catch(() => null)`   |
| A rollback, a cleanup, or one item of a loop           | `try` / `catch` / `finally`   |

capsule is for codebases that keep plain `throw` and want **one obvious way to handle errors at each boundary**.

## For AI coding agents

- [`AGENTS.md`](./AGENTS.md#adopting-capsule) has rules for applying capsule consistently across a codebase. Copy that section into your repo.
- [`llms.txt`](./llms.txt) and [`llms-full.txt`](./llms-full.txt) are shipped in the npm package.

## Migrating from the pre-release API

| Before                                        | Now                                         |
| --------------------------------------------- | ------------------------------------------- |
| `Capsule(fn)(...h)` / `SyncCapsule(fn)(...h)` | `capsule(fn, ...h)`                         |
| `CaughtError(Cls, cb)`                        | `on(Cls, cb)`, where `cb` gets the instance |
| `CaughtErrorBy<E>(['status', 404], cb)`       | `on({ status: 404 }, cb)`                   |
| `UnCaughtError(cb)`                           | `otherwise(cb)`, which must be last         |

Unmatched errors now **rethrow**; before, they returned `undefined`. Handler return values are now the result. See [CHANGELOG](./CHANGELOG.md).

## License

MIT
