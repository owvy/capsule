# Changelog

## [3.1.0](https://github.com/owvy/capsule/compare/capsule-v3.0.0...capsule-v3.1.0) (2026-12-17)


### Features

* on() lists mix classes and shapes; literal values need no as const ([#9](https://github.com/owvy/capsule/issues/9)) ([c4e5d42](https://github.com/owvy/capsule/commit/c4e5d4200d6287750e6a4baee5365085097e9a7c))

## [3.0.0](https://github.com/owvy/capsule/compare/capsule-v2.0.0...capsule-v3.0.0) (2026-12-16)


### ⚠ BREAKING CHANGES

* otherwise() now receives TimeoutError. To keep the old behaviour, add on({ name: 'TimeoutError' }, (e) => { throw e; }) before otherwise().

### Features

* match error.cause, a fetch no-answer recipe, and stricter typing and checks ([#6](https://github.com/owvy/capsule/issues/6)) ([eae5043](https://github.com/owvy/capsule/commit/eae50438eeb3bdb6366dd88cab3e57ae5300fa7a))
* on(Class, shape, then) matches a class and a shape together ([#4](https://github.com/owvy/capsule/issues/4)) ([cfdd197](https://github.com/owvy/capsule/commit/cfdd197bbf4c966bcee58afa4ec91996d2660734))


### Bug Fixes

* otherwise() receives TimeoutError; only AbortError is skipped ([#3](https://github.com/owvy/capsule/issues/3)) ([69237f3](https://github.com/owvy/capsule/commit/69237f31be13ffe1d0217987877e749c8eff2813))

## 2.0.0

First npm release, published as `@owvy/capsule`. This is a rewrite of the pre-release `Capsule`/`SyncCapsule` API, built around one wrapper and one matcher.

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
