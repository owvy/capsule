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
3. `otherwise` is last and appears at most once, and it never receives `AbortError` or `TimeoutError`.
4. A matcher that throws counts as "no match" and never replaces the original error.
5. Sync vs async follows what `fn` returns at runtime: a returned thenable means a `Promise`, anything else means sync. A synchronous throw is handled synchronously.
6. Invalid setup throws `TypeError` at wrap time.
7. Return types: `any` never leaks (it becomes `unknown`), `void` handlers contribute `undefined`, and `never` functions return only their fallbacks.
8. **There is no `any` in `src/` or in the published `.d.ts`.** Use `unknown` and `never` instead.
9. **Zero runtime dependencies.** Size budget: core ≤ 900 B, http ≤ 600 B (brotli).
10. No global state, no logging, no side effects on import.

### Rules for changes

- Every behaviour change needs a **runtime test and a type test**. Coverage must stay at 100%.
- README snippets must mirror a compiling file in `examples/`, which `tsc` checks. The opening example lives in `examples/readme.ts`.
- Keep `llms.txt`, `README.md` and this file consistent. `llms-full.txt` is generated, so don't edit it by hand.
- Update `CHANGELOG.md`.

## Adopting capsule

Rules for agents introducing `@gplopes/capsule` into a codebase. Apply them consistently.

1. **Wrap at boundaries, not everywhere.** That means repositories and data access, external API clients, route and queue handlers, and jobs. Pure functions don't need capsule.
2. **Only catch what you can handle.** Each handler must return a meaningful fallback or translate the error into a domain error. Unknown errors must propagate.
3. **Never silence errors.** Don't write `otherwise(() => undefined)` or `otherwise(() => null)`. Use `otherwise` only to log and rethrow, or at the outermost boundary (an HTTP 500 response, a job failure record).
4. **Matcher preference:** `on(Class)`, then `on(Class, { key: value })`, then `when({ key: value })`, then `when(predicate)`. Use `status()` from `@gplopes/capsule/http` for HTTP errors.
5. **Share policies.** Put reusable handler arrays in one module (for example `src/errors/policies.ts`), **declare them `as const`**, and spread them: `capsule(fn, ...readPolicy)`.
6. **Fallbacks are part of the contract.** The inferred return type includes them, for example `Promise<User | null>`. Update callers, and don't cast the fallback away.
7. **Pass `async` functions.** If the function you wrap is not `async` but returns a promise, wrap it as `capsule(async (...a) => f(...a), …)` so synchronous throws become rejections. Don't wrap lazy query builders; wrap the function that awaits them. Always call `assertOk(response)` after `fetch`.
8. **Use the three-argument form to refine:** `on(Class, predicate, handler)`. Two arguments means `on(Class, handler)`.
9. **Keep matchers narrow.** `on(Error)` or `on(TypeError)` also catches programming bugs. Match on a specific class, code or message.
10. **Respect cancellation.** `otherwise` already skips `AbortError` and `TimeoutError`, so don't catch them unless you intend to.
11. **Don't mix paradigms.** If the codebase uses `neverthrow`, `better-result` or `Effect`, don't introduce capsule.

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
