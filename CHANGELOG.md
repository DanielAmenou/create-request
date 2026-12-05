# Changelog

## Unreleased

### Fixed

- A request with `withTimeout()` no longer keeps the Node.js process alive when its body is never read. A script or serverless handler that only checked the status or headers of `getResponse()` waited for the full timeout before exiting. The timeout still applies when the body is read.
- A `ResponseWrapper` returned by a response interceptor can now reuse or pipe the original body (`response.raw.body`). Previously the original body was cancelled, so readers failed with `Response body already consumed`, and a piped body was read without the timeout.
- An error interceptor that returns a value other than a `RequestError` or a `ResponseWrapper` now fails the request with an `"INTERCEPTOR"` error (the value is in `cause`). Previously the request rejected with that value itself.
- A URL with credentials (`https://user:pass@host`) now fails with `"VALIDATION"` before the request is sent. Previously it failed with `"NETWORK"`, was retried, and its message included the password. Use `withBasicAuth()` instead.
- A `ResponseWrapper` created in an interceptor without a URL now takes the URL and method of the request, so errors raised while reading it identify the request.
- JSDoc examples that did not compile (the ones editors show on hover): `error.data`, `withFetch()` with undici or Next.js, and the `getBody()`, `getJson()` and `getData()` examples of `ResponseWrapper`. `npm run test:types` now compiles every JSDoc example, like the README code blocks.

### Internal

- `attw` and `publint` run in `npm run pack:check` only, so `npm pack --dry-run` and `npm publish --dry-run` work again.
- Dependabot also updates npm dev dependencies.

## 2.2.1 — 2026-10-10

### Fixed

- `getJson()`, `getText()`, `getBlob()`, `getArrayBuffer()`, `getFormData()`, `getData()` and `getResult()` now read the body as part of each attempt, so a failure while reading it goes through the retry policy and the error interceptors like a failure before the response. Before, the body was read after both had finished: a body that stalled past `withTimeout()` was not retried, and error interceptors never saw a timeout or abort during the read, a connection dropped mid-body, invalid JSON, a schema mismatch or GraphQL errors. The default policy retries only the timeout; a custom `shouldRetry` now also receives the other errors (with `status` set). A `ResponseWrapper` returned by an error interceptor is read by the same reader, and if that read fails, the next interceptor receives the error. `getResponse()` and `getBody()` are unchanged: they resolve before the body is read.
- A `getData()` selector that returns a rejected promise is reported as a `"PARSE"` error, like a selector that throws; it used to reject with the raw error.
- A Node.js stream (`fs.createReadStream()`, a `Readable`) or another async iterable passed to `withBody()` is sent as a stream body (`duplex: "half"`, never retried), the way undici's `fetch` expects. Before, it was JSON-encoded: `withBody(fs.createReadStream(file))` sent the stream object's fields, local file path included, as `application/json`, and an async generator sent `{}`.
- `getBody()` now has the type `fetch` gives `response.body` (`Response["body"]`), so piping it through a `TextDecoderStream`, the usual way to read server-sent events or LLM output, compiles with TypeScript 5.9 and later. Its old type, `ReadableStream<Uint8Array>`, allows `SharedArrayBuffer`-backed chunks, which `TextDecoderStream` in the TypeScript 5.9 DOM lib rejects. In a Node-only project (`@types/node` without the DOM lib) the type is `@types/node`'s, as for `fetch`.

### Internal

- The full import is 16 B smaller (min+gzip) than in 2.2.0 despite both fixes: class fields are declared instead of being emitted as parameter properties, and the schema check is shorter.
- CI fails on packaging problems found by attw or publint (`npm run pack:check`); the build only warned about them.
- The release workflow runs the full check and packs the tarball in a job without credentials. A separate job in the `npm` environment publishes that tarball with trusted publishing and provenance; it checks out nothing and runs no scripts, so no dependency runs while an npm token can be minted. A third job creates the GitHub release. Actions are pinned to commit SHAs and kept current by Dependabot.

## 2.2.0 — 2026-10-09

### Added

- `create.query()`, `createQuery()`, `api.query()` and the `QueryRequest` type for the HTTP `QUERY` method ([RFC 10008](https://www.rfc-editor.org/rfc/rfc10008)): a safe, idempotent read whose query is sent in the body, for searches too large or too structured for a URL. `"QUERY"` joins the `Method` and `BodyMethod` unions, so `withBody()` and `withGraphQL()` accept it and `withRetries({ methods })` can list it; a `switch` that handles every `Method` needs a `"QUERY"` case.

## 2.1.0 — 2026-10-03

### Added

- `withHeaders()` also accepts a `Headers` object or `[name, value]` pairs, the other forms `fetch` accepts, on requests and api instances. Before, a `Headers` object was a type error and sent no header at all, and pairs sent a header named `0`.
- `RequestError#toJSON()` and the `RequestErrorJSON` type: `JSON.stringify(error)` now gives `{ name, code, message, method, url, status }`. Before, it had no message, an empty `response` object, the whole body (up to 1 MB) and the full URL; now the URL loses its query string, which may hold API keys or tokens.

## 2.0.0 — 2026-10-01

A ground-up rewrite with the same fluent API, a fifth fewer bytes on the wire, a 70 % smaller package and none of the known bugs. See [MIGRATION.md](MIGRATION.md) for the v1 → v2 map.

### Breaking

- **Node.js 22+** is required. The package ships `dist/index.js` (ESM), `dist/index.cjs` (CommonJS) and bundled declaration files; the `production` export condition and the `dist/library/*` files are gone.
- **No global configuration.** `create.config` and the `Config` singleton are removed; defaults live on immutable api instances (`createApi()` / `create.api()`), which now have every request method except body and signal ones, derived from the request type.
- **String literals instead of enums.** The `.withCache.NO_CACHE()`-style getters and the runtime enums (`CacheMode`, `CredentialsPolicy`, `RequestMode`, `RedirectMode`, `ReferrerPolicy`, `RequestPriority`, `SameSitePolicy`, `HttpMethod`) are removed; the setters take the DOM string unions.
- **CSRF is explicit.** Nothing is sent automatically: `withCsrf()` enables the XSRF-cookie → header copy (same-origin only), `withCsrf({ token })` sends a token you hold; `withoutCsrfProtection()`, `withAntiCsrfHeaders()` and `X-Requested-With` by default are gone.
- **One request class.** `GetRequest`, `PostRequest`, … are now type aliases of `HttpRequest<M, T>`; construct requests with the factories.
- `getJson<T>()` returns `Promise<T>` (an empty body still yields `null` at runtime); `getData`'s selector receives `T`, not `T | null`.
- `RequestError` takes an options object (`{ code, url, method, … }`), `error.getJson()` becomes `error.data`, and the static factories are removed. Messages are readable (`HTTP 404 Not Found`, `Request timed out after 5000ms`, …) and every rejection carries a `code`.
- Retries only retry retriable failures (network errors, timeouts, 408/425/429/500/502/503/504), with exponential backoff by default and `Retry-After` support; validation errors are not retried by default, aborts and stream bodies never; error interceptors run once, after the last attempt.
- `withQueryParams` replaces a key that is already present instead of appending; `null` removes it.
- Interceptors run in registration order (api-level first); a request interceptor may return nothing; `config.headers` is a lower-case-keyed copy; short-circuit responses go through the status check.
- `withCookie` / `withCookies` take string values sent verbatim; `CookieOptions` and `CookieUtils` are gone.
- `error.response`'s body is consumed when `error.body` is captured; `body` is capped at 1 MB (a larger declared `Content-Length` leaves the body unread, a longer chunked or compressed body is cut off and `body` is `undefined`).

### Added

- `withSignal(signal)` (combinable), `getResult()` (`{ data, error }`), `getFormData()`, `clone()`, `create.delete()` / `api.delete()`, `withCsrf(options)`, `isRequestError()`.
- Standard Schema validation: `getJson(schema)`, `getData(schema, selector?)`, `getResult(schema)` with zod, valibot, arktype and any other implementation — typed from the schema, failures have `code: "VALIDATION"` and `error.issues`.
- Response types at the request: `api.get<User>("/me").getJson()`.
- `RetryConfig.statuses`, `methods`, `maxDelay`, `shouldRetry`, `onRetry`; the `delay` callback receives `{ attempt, error }`, `onRetry` receives `{ attempt, error, delay }`.
- Query values accept numbers, booleans, `Date`s, arrays and `URLSearchParams`; header values accept numbers and `null` (unset).
- `DELETE` requests can carry a body; `ReadableStream` bodies are sent with `duplex: "half"`.
- `withRedirect("manual")` and `withMode("no-cors")` resolve with the redirect / opaque response.
- `withTimeout()` covers the whole exchange (response and body read); `0` / `Infinity` remove a timeout; a signal from `AbortSignal.timeout()` is reported as `"TIMEOUT"`.
- Response and error interceptors receive the `HttpRequest` as a second argument, so a failed request can be replayed with `request.clone()`.
- `withQueryParams`, `withHeaders`, `withCookies` and `withGraphQL` variables accept interface-typed objects.
- A `FormData` body drops any `Content-Type` (fetch sets the multipart boundary); an already-aborted signal fails the request before interceptors run; api defaults are validated when set; `Retry-After` accepts decimals.

### Fixed

- Reading a body in two formats (`getText()` then `getJson()`, …) no longer throws "Body used".
- Aborts with a custom reason are classified as aborted; network errors carry the underlying cause's message (or code) in their own message and keep `cause`; timeouts are detected from the signal, not from message text.
- Query strings are inserted before a `#fragment`; `./users` joins onto a base URL cleanly.
- Case-insensitive header merging; basic auth handles UTF-8 credentials.
- Library options (`timeout`, `retries`, …) no longer leak into `fetch`'s `RequestInit`.
- The timeout starts after request interceptors ran.
- An interceptor's header mutations no longer persist on the request across executions.
- A `URIError` from a malformed cookie can no longer escape `getResponse()`.
- `import { RequestError } from "create-request"` tree-shakes to ≈ 0.2 KB.

### Security

- CSRF/XSRF tokens are attached only to same-origin requests, judged on the final URL after interceptors and before any redirect, unless `crossOrigin: true` is passed (v1 leaked them to every host, cf. axios CVE-2023-45857). Outside a browser every URL counts as same-origin; `fetch` forwards custom headers across redirects, so pair `withCsrf()` with `withRedirect("error")` on endpoints that may redirect elsewhere.
- Error bodies are capped at 1 MB however they are encoded (a compressed or chunked 5xx can no longer inflate into memory), header values `fetch` would reject fail before the request is sent instead of being retried, and header/cookie objects are read by own keys only.

### Internal

- Build with `tsdown`; ESLint (typescript-eslint strict), Prettier, lint-staged and commitlint; CI on Node 22/24 with lint, type-check, type tests (including every README code block), 100% test coverage, package linting (`attw`, `publint`) and a `size-limit` gate; npm publishing with provenance.

## 1.6.1 and earlier

See the [GitHub releases](https://github.com/DanielAmenou/create-request/releases).
