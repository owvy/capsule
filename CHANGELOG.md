# Changelog

## 2.0.0

First npm release, published as `@gplopes/capsule`. This is a rewrite of the pre-release `Capsule`/`SyncCapsule` API.

### Added

- `capsule(fn, ...handlers)`: one entry point for sync and async functions. The return type is inferred as `original | handler returns`.
- `on(Class | Class[], handler)` and `on(Class, where, handler)`, which match on typed properties across several keys or on a predicate.
- `when(shape | predicate | guard, handler)` for errors without a class.
- `otherwise(handler)`: an explicit catch-all that must come last and skips `AbortError` and `TimeoutError`.
- Inline handlers get `ctx.args` typed as the wrapped function's parameters (up to 6 handlers).
- A matcher that throws is treated as no match, so the original error is kept.
- `@gplopes/capsule/http`: `status()`, `getStatus()`, `assertOk()`, `HttpStatusError`.
- `AGENTS.md`, `llms.txt` and `llms-full.txt` for AI coding agents.
- ESM and CJS builds, strict types with no `any`, 100% test coverage, and type tests.

### Breaking (vs. pre-release API)

- Unmatched errors **rethrow**; before, they returned `undefined`.
- A handler's return value is now the call's result.
- The `on()` handler receives the error instance; before, it was typed as the class.
- Falsy thrown values go through normal matching.
- `otherwise` no longer receives `AbortError`.
- Renamed: `CaughtError` → `on`, `CaughtErrorBy` → `on(Class, where)`, `when` or `status`, `UnCaughtError` → `otherwise`.
