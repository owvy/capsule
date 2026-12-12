# Changelog

## 2.0.0

First npm release, published as `@gplopes/capsule`. This is a rewrite of the pre-release `Capsule`/`SyncCapsule` API, built around one wrapper and one matcher.

### API

- `capsule(fn, ...handlers)`: one entry point for sync and async functions. The return type is inferred as `original | fallbacks`, and `any` never leaks.
- `on(match, then)`:
  - `match` is a class, a list of classes, or a shape object. In a shape, `status` is HTTP-aware (`404`, `[404, 409]`, `'5xx'`).
  - `then` is a value, or `(error, ctx) => value`.
  - `ctx.args` is typed from `fn`, and `ctx.status` is set for status shapes.
- `otherwise(fn)`: the catch-all, for custom checks. It must be last and never receives `AbortError` or `TimeoutError`.
- `throwIfNotOk(response)` and `HttpStatusError` make `fetch` throw on 4xx/5xx.
- A matcher that throws (a getter or Proxy) counts as no match, so the original error is kept.
- `AGENTS.md`, `llms.txt` and `llms-full.txt` are included for AI coding agents.
- Ships ESM and CJS, strict types with no `any`, 100% test coverage and type tests.

### Breaking (vs. pre-release API)

- Unmatched errors **rethrow**; before, they returned `undefined`.
- A handler's return value is now the call's result.
- The class-match handler receives the error instance; before, it was typed as the class.
- Renamed: `CaughtError` → `on(Class, …)`, `CaughtErrorBy` → `on({ key: value }, …)`, `UnCaughtError` → `otherwise`.
