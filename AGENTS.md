# AGENTS.md

This file has two audiences. **Contributing** is for agents working on this repo. **Adopting capsule** is for agents applying the library in another codebase; copy that section into the consumer repo's `AGENTS.md` or `CLAUDE.md`.

## Contributing to capsule

### Commands

- `npm run check` runs lint (the strict [`@owvy/config`](https://github.com/owvy/config) ESLint and Prettier rules), typecheck, tests with type tests and coverage, mutation tests, build, the size budget, the no-`any` check, the tarball check (only the expected files, no source maps, no runtime dependencies), the public-types snapshot (`api/capsule.d.ts`) and the type contract compiled against `dist` (`test-dist/contract.ts`). Run it before finishing. CI also runs `publint`, `attw` and `knip`, and checks the types on TypeScript 5.4, 5.9 and 7.
- `npm test` runs the runtime tests (`src/*.test.ts`) and type tests (`src/*.test-d.ts`), which sit beside the code they test.
- `npm run test:mutation` runs [Stryker](https://stryker-mutator.io/) (about 25 s). Every mutant must be killed (`thresholds.break: 100` in `stryker.config.mjs`).
- `npm run build` builds `dist/` with tsdown and regenerates `llms-full.txt`.

### Layout

One file per job in `src/`: `capsule.ts` (the wrapper), `on.ts` (matchers), `status.ts` (HTTP status reading), `otherwise.ts`, `http.ts` (`throwIfNotOk`, `HttpStatusError`) and `internal.ts` (the handler brand and shared helpers). `index.ts` only re-exports. Tests sit beside the code (`on.test.ts`, `on.test-d.ts`), and shared fixtures live in `src/test/fixtures.ts`.

The source is functional: ESLint (`eslint-plugin-functional`) forbids `let`, mutation, `this`, classes and loops in `src/`. An exception needs an `eslint-disable` comment that gives the reason, as in `capsule.ts` (forwarding the caller's `this`) and `http.ts` (`HttpStatusError` must be a class).

### Invariants (do not break)

1. **Unmatched errors rethrow unchanged.** The error is the same object, with no wrapping.
2. First match wins, and exactly one handler runs. A handler's return value is the result.
3. `otherwise` is last and appears at most once, and it never receives `AbortError`. A `TimeoutError` is a failure and does reach it.
4. A matcher that throws counts as "no match" and never replaces the original error.
5. Sync vs async follows what `fn` returns at runtime: a returned thenable means a `Promise`, anything else means sync. A synchronous throw is handled synchronously.
6. Invalid setup throws `TypeError` at wrap time.
7. Return types: `any` never leaks (it becomes `unknown`), `void` handlers contribute `undefined`, and `never` functions return only their fallbacks.
8. **There is no `any` in `src/` or in the published `.d.ts`.** Use `unknown` and `never` instead.
9. **Zero runtime dependencies.** Size budget: ≤ 1.3 kB (brotli). Error messages stay readable; don't golf them to fit.
10. **The public API stays at four exports plus one class:** `capsule`, `on`, `otherwise`, `throwIfNotOk`, `HttpStatusError`. `on` only accepts data (a class, a shape, a list mixing classes and shapes, or classes followed by a shape), never predicates. Shape values are primitives, except `status` (HTTP patterns) and `cause` (what `on` takes, matched against `error.cause`).
11. No global state, no logging, no side effects on import.

### Rules for changes

- Types are part of the contract, guarded three ways: type tests beside the code (`src/*.test-d.ts`), the type contract against the published build (`test-dist/contract.ts`, also run on TypeScript 5.4, 5.9 and 7 in CI), and the snapshot of the public types (`api/capsule.d.ts`). A change to the public types fails the check until you run `npm run api:update` and commit the snapshot, so it shows up as a reviewed diff.
- Every behaviour change needs a **runtime test and a type test**, and a type behaviour users rely on also gets a line in `test-dist/contract.ts`. Coverage and the mutation score must stay at 100%. A mutant that no test can kill (an equivalent mutant) gets a `// Stryker disable` comment that says why. Never lower a threshold.
- README snippets must mirror a compiling file in `examples/`, which `tsc` checks. The opening example lives in `examples/readme.ts`.
- Keep `llms.txt`, `README.md` and this file consistent. `llms-full.txt` is generated, so don't edit it by hand.
- Give the PR a [Conventional Commits](https://www.conventionalcommits.org/) title (`fix: …`, `feat: …`, `feat!: …` for breaking changes). PRs are squash-merged, and release-please writes `CHANGELOG.md` and the version from those titles. Don't edit either by hand.

## Adopting capsule

Rules for agents introducing `@owvy/capsule` into a codebase. There is **one way** to do each thing, so apply it consistently.

1. **Wrap at boundaries, not everywhere.** That means repositories and data access, external API clients, route and queue handlers, and jobs. Pure functions don't need capsule.
2. **Only catch what you can handle.** Each `on` must return a meaningful fallback or translate the error into a domain error. Unknown errors must propagate.
3. **How to match**, in this order of preference:
   - an error class: `on(NotFoundError, null)`
   - HTTP: `on({ status: 404 }, null)`, `on({ status: '5xx' }, …)`
   - a class narrowed by a shape, when other errors could share the shape: `on(ApiError, { status: 404 }, null)`
   - a code or name: `on({ code: 'ECONNRESET' }, …)`
   - the reason one level down, as Node's fetch reports it: `on(TypeError, { cause: { code: 'ECONNREFUSED' } }, …)`
   - anything needing logic: inside `otherwise((e) => { if (…) return x; throw e; })`
4. **Fallback values are written directly:** `on(NotFoundError, null)`, not `on(NotFoundError, () => null)`. Use a function only when you need the error, the args or logic.
5. **Never silence errors.** `otherwise` must log and rethrow, or sit at the outermost boundary (an HTTP 500 response, a job failure record), or rethrow after its custom check.
6. **Reuse handlers as named constants** in one module (for example `src/errors/handlers.ts`): `export const notFoundIsNull = on({ status: 404 }, null)`, used as `capsule(fn, notFoundIsNull, logAndRethrow)`.
7. **Fallbacks are part of the contract.** The inferred return type includes them, for example `Promise<User | null>`. Update callers, and don't cast the fallback away.
8. **Pass `async` functions.** If the function you wrap is not `async` but returns a promise, wrap it as `capsule(async (...a) => f(...a), …)`. Don't wrap lazy query builders; wrap the function that awaits them. With plain `fetch`, always call `throwIfNotOk(await fetch(url))`; axios, ky, ofetch and got already throw errors with a status. For a request that gets no answer (offline, timed out), use the `fetchAnswer` recipe in `examples/fetch-network.ts`.
9. **Keep matchers narrow.** `on(Error)` or `on(TypeError)` also catches programming bugs. Match on a specific class, status or code. One exception: around a function that is **only** `fetch(request)` with a `Request` built beforehand, `on(TypeError, …)` is how you catch a network failure, since its message differs per runtime. Build the `Request` outside the capsule: fetch also throws a `TypeError` for a bad URL, header or body, and those are bugs. Narrow it with `cause` where you can. The `fetchAnswer` recipe does this.
10. **Several clients can share a status.** `{ status }` also reads `statusCode` and `response.status`, so `on({ status: 404 }, …)` matches every client's 404. When the wrapped function calls more than one, use `on(ApiError, { status: 404 }, …)`.
11. **Respect cancellation.** `otherwise` already skips `AbortError`, so match it explicitly only if you mean it. A `TimeoutError` (for example from `AbortSignal.timeout`) is a failure, so `otherwise` handles it like any other.
12. **Don't mix paradigms.** If the codebase uses `neverthrow`, `better-result` or `Effect`, don't introduce capsule.

### Migration recipe: try/catch → capsule

```ts
// Before
async function findUser(id: string) {
  try {
    return await db.users.get(id);
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    throw e;
  }
}

// After
const findUser = capsule(async (id: string) => db.users.get(id), on(NotFoundError, null));
```

Leave a try/catch alone if it relies on `finally`, manages a resource, rolls something back and rethrows, or does its handling in the middle of the function body (for example one item of a loop). For a one-off best-effort call you don't reuse, a plain `.catch(() => fallback)` is fine.
