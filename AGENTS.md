# AGENTS.md

This file has two audiences. **Contributing** is for agents working on this repo. **Adopting capsule** is for agents applying the library in another codebase; copy that section into the consumer repo's `AGENTS.md` or `CLAUDE.md`.

## Contributing to capsule

### Commands

- `npm run check` runs everything CI runs: typecheck, lint, tests with type tests and coverage, build, `publint`, `attw`, size budget and the no-`any` check. Run it before finishing.
- `npm test` runs the runtime tests (`test/*.test.ts`) and type tests (`test/*.test-d.ts`).
- `npm run build` builds `dist/` with tsdown and regenerates `llms-full.txt`.

### Invariants (do not break)

1. **Unmatched errors rethrow unchanged.** The error is the same object, with no wrapping.
2. First match wins, and exactly one handler runs. A handler's return value is the result.
3. `otherwise` is last and appears at most once, and it never receives `AbortError`.
4. Sync functions stay sync and promise-returning functions return a `Promise`.
5. Invalid setup throws `TypeError` at wrap time.
6. **There is no `any` in `src/` or in the published `.d.ts`.** Use `unknown` and `never` instead.
7. **Zero runtime dependencies.** Size budget: core ≤ 900 B, http ≤ 600 B (brotli).
8. No global state, no logging, no side effects on import.

### Rules for changes

- Every behaviour change needs a **runtime test and a type test**. Coverage must stay at 100%.
- Every README example must exist as a compiling file in `examples/`. `tsc` checks it.
- Keep `llms.txt`, `README.md` and this file consistent. `llms-full.txt` is generated, so don't edit it by hand.
- Update `CHANGELOG.md`.

## Adopting capsule

Rules for agents introducing `@gplopes/capsule` into a codebase. Apply them consistently.

1. **Wrap at boundaries, not everywhere.** That means repositories and data access, external API clients, route and queue handlers, and jobs. Pure functions don't need capsule.
2. **Only catch what you can handle.** Each handler must return a meaningful fallback or translate the error into a domain error. Unknown errors must propagate.
3. **Never silence errors.** Don't write `otherwise(() => undefined)` or `otherwise(() => null)`. Use `otherwise` only to log and rethrow, or at the outermost boundary (an HTTP 500 response, a job failure record).
4. **Matcher preference:** `on(Class)`, then `on(Class, { key: value })`, then `when({ key: value })`, then `when(predicate)`. Use `status()` from `@gplopes/capsule/http` for HTTP errors.
5. **Share policies.** Put reusable handler arrays in one module (for example `src/errors/policies.ts`) and spread them: `capsule(fn, ...notFoundAsNull, logAndRethrow)`.
6. **Fallbacks are part of the contract.** The inferred return type includes them, for example `Promise<User | null>`. Update callers, and don't cast the fallback away.
7. **Use `async` functions** for async work. Always call `assertOk(response)` after `fetch`.
8. **Respect cancellation.** `otherwise` already skips `AbortError`, so don't catch it unless you intend to.
9. **Don't mix paradigms.** If the codebase uses `neverthrow`, `better-result` or `Effect`, don't introduce capsule.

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
const findUser = capsule(
  async (id: string) => db.users.get(id),
  on(NotFoundError, () => null),
);
```

Leave a try/catch alone if it relies on `finally`, manages a resource, or does its handling in the middle of the function body.
