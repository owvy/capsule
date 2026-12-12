# capsule

**Declarative, typed catch policies for TypeScript functions.**
Wrap a function once with ordered handlers. First match wins, unmatched errors rethrow, and whatever a handler returns becomes a typed fallback. Sync and async. Zero dependencies, about 1 kB.

```ts
import { capsule, on } from '@gplopes/capsule';
import { assertOk, status } from '@gplopes/capsule/http';

const getUser = capsule(
  async (id: string) => parseUser(await assertOk(await fetch(`/users/${id}`)).json()),
  status(404, () => null), // fallback value
  on(SchemaError, (e) => {
    throw new ValidationError('Invalid user payload', { cause: e }); // translate
  }),
);

const user = await getUser('42'); // User | null, fully inferred
```

- **Rethrow by default.** Only the errors you name are handled. Everything else propagates unchanged, so bugs never vanish.
- **Typed fallbacks.** The wrapped function's return type is `original | handler returns`.
- **Call sites don't change.** The wrapper has the same parameters, `this`, `name` and `length`, and it stays async when the original was async.
- **Policies are data.** Handler arrays can be shared and spread across a codebase.
- **Strict.** There is no `any` in the published types. The library is built with `strict`, `exactOptionalPropertyTypes` and `isolatedDeclarations`.

## Install

```sh
npm install @gplopes/capsule
```

Ships ESM and CJS, with types for both. Requires Node ≥ 22 or any modern runtime (Bun, Deno, browsers), and TypeScript ≥ 5.4 with `moduleResolution` set to `node16`, `nodenext` or `bundler`.

## API

### `capsule(fn, ...handlers)`

Returns a function with `fn`'s signature. Handlers are tried in order and the first match runs. Its return value becomes the result, or it throws to translate the error. If nothing matches, the original error is rethrown.

With up to 6 handlers written inline, each handler's `ctx.args` is typed as `fn`'s parameters. With more handlers, it falls back to `readonly unknown[]`.

The return type is `original | handler returns`. A `void` handler adds `undefined`. A handler returning `any` (for example `.json()`) adds `unknown`, so `any` never leaks into your types.

### `on(Class | Class[], handler)` / `on(Class, where, handler)`

Matches with `instanceof`. `where` is either a partial object of the instance's properties, where every key must match by `Object.is`, or a predicate.

```ts
on(NotFoundError, () => null);
on([TimeoutError, NetworkError], () => cached());
on(HttpError, { status: 404, code: 'NO_USER' }, () => null);
on(
  HttpError,
  (e) => e.status >= 500,
  () => retryLater(),
);
```

The handler receives the **instance**, typed as such, plus `ctx` (`{ args }`, the original call arguments). `where` values must be primitives, because they are compared with `Object.is`.

> ⚠️ `on(Class, predicate)` with **two** arguments treats the predicate as the _handler_, so its boolean becomes the result. To refine with a predicate, pass three arguments: `on(Class, predicate, handler)`.

### `when(shape | predicate | guard, handler)`

For errors without a usable class: Node system errors, driver errors, cross-realm errors, thrown strings. In a shape, every key (symbol keys included) must be **present** on the error and equal by `Object.is`. Inherited properties count.

```ts
when({ code: 'ECONNRESET' }, () => retry());
when(
  (e): e is QuotaError => isQuotaError(e),
  (e) => e.resetAt,
);
```

### `otherwise(handler)`

Catch-all, and it must be the last handler. It **never receives `AbortError` or `TimeoutError`**, so cancellation keeps propagating. If you call `controller.abort(reason)` with a custom reason, that reason is thrown as-is and can't be detected. Call `abort()` with no reason, or match your reason explicitly. Use it to log and rethrow, or at a top-level boundary. Don't use it to silence errors.

### `@gplopes/capsule/http`

| Export                            | What it does                                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `status(404 \| [..] \| '5xx', h)` | Matches by HTTP status. The handler's `ctx.status` holds the code.                                                             |
| `getStatus(error)`                | Reads `.status`, `.statusCode` or `.response.status` (fetch, axios, ky, ofetch). Returns an integer in 100–599 or `undefined`. |
| `assertOk(response)`              | `fetch` doesn't throw on 4xx/5xx; this does, with a `HttpStatusError`.                                                         |
| `HttpStatusError`                 | `{ status, response }`, and supports `cause`.                                                                                  |

## Semantics

1. Handlers are tried in declaration order. **The first match wins** and exactly one handler runs.
2. **Unmatched errors rethrow unchanged.** The error is the same object, with no wrapping and no added `cause`.
3. A handler's return value becomes the result, awaited for promise-returning functions. A throw inside a handler propagates.
4. **A matcher that throws counts as "no match"**, for example a predicate bug, a throwing getter or a revoked Proxy. It never replaces the original error.
5. Non-`Error` throwables (strings, `null`, plain objects) are never coerced. Class and shape matchers skip primitives.
6. `otherwise` must be last and appear at most once. It never receives `AbortError` or `TimeoutError`. Explicit matchers can still catch them.
7. `this` is forwarded to `fn`. Handlers get `ctx.args`.
8. Invalid setup throws `TypeError` **at wrap time**, not at call time: `otherwise` not last, an empty shape, an invalid status pattern, or an unbranded handler.
9. Sync vs async is decided **at runtime from what `fn` returns**. Two caveats:
   - If a non-`async` function that is typed to return a promise throws _synchronously_, the error is handled synchronously. Use `async` functions, or wrap the function: `capsule(async (...a) => f(...a), …)`.
   - A returned thenable is turned into a native `Promise`, and its `.then` is called right away. Lazy query builders (Knex, Drizzle, `PrismaPromise`) run immediately and are no longer builders. Wrap the function that `await`s them instead.
10. There is no global state, no logging and no patching. Module evaluation has no side effects.

## Recipes

Every snippet below also exists as a file in [`examples/`](./examples), and those files are type-checked in CI.

**Shared policies.** Define them once, declare them `as const`, and spread them everywhere:

```ts
export const readPolicy = [
  status(404, () => null),
  otherwise((error, { args }) => {
    logger.error('Unhandled error at boundary', { error, args });
    throw error;
  }),
] as const;

export const getInvoice = capsule(async (id: string) => loadInvoice(id), ...readPolicy);
```

**Translate infrastructure errors into domain errors:**

```ts
export const createUser = capsule(
  async (user: User) => db.insertUser(user),
  when({ code: '23505' }, (e, { args: [user] }) => {
    throw new ConflictError(`User ${user.email} already exists`, { cause: e });
  }),
);
```

## When not to use capsule

| You want                                               | Use                           |
| ------------------------------------------------------ | ----------------------------- |
| Errors as typed values, `andThen` chains               | `neverthrow`, `better-result` |
| Exhaustive handling of tagged errors, an effect system | `Effect` (`catchTag`)         |
| General pattern matching                               | `ts-pattern`                  |
| Turning a sync throw into a rejection, once            | `Promise.try`                 |

capsule is for codebases that keep plain `throw` and want **one consistent, reviewable catch policy at each boundary**. TypeScript can't know what a function throws, so capsule doesn't pretend to track error types. It types what you _return_.

## For AI coding agents

- [`AGENTS.md`](./AGENTS.md#adopting-capsule) has the rules for applying capsule across a codebase. Copy that section into your repo.
- [`llms.txt`](./llms.txt) and [`llms-full.txt`](./llms-full.txt) are shipped in the npm package.

## Migrating from the pre-release API

| Before                                        | Now                                                 |
| --------------------------------------------- | --------------------------------------------------- |
| `Capsule(fn)(...h)` / `SyncCapsule(fn)(...h)` | `capsule(fn, ...h)`                                 |
| `CaughtError(Cls, cb)`                        | `on(Cls, cb)`, where `cb` now receives the instance |
| `CaughtErrorBy<E>(['status', 404], cb)`       | `on(E, { status: 404 }, cb)` or `status(404, cb)`   |
| `UnCaughtError(cb)`                           | `otherwise(cb)`, which must be last                 |

Unmatched errors now **rethrow** where before they returned `undefined`, and handler return values are now the result. See [CHANGELOG](./CHANGELOG.md).

## License

MIT
