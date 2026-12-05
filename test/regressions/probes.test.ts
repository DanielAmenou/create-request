/**
 * Regression tests for the bugs confirmed by the runtime probes of the fix plan (plans/14-fix-plan.md, items 1–5): one
 * test per bug, named after its probe id (F2, G1, G2, A5, A9, A10).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import create, { type FetchFunction, RequestError, ResponseWrapper, isRequestError } from "../../src/index.js";
import { asError, json, status, stub, unexpected } from "../utils/helpers.js";

const activeTimers = (): number => process.getActiveResourcesInfo().filter(resource => resource === "Timeout").length;

/** A fetch whose body sends `{"part":1` at once and `}` after `ms`, erroring with the abort reason if the signal aborts first. */
const slowBody =
  (ms: number): FetchFunction =>
  async (_url, init) =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"part":1'));
          init.signal!.addEventListener("abort", () => controller.error(init.signal!.reason));
          setTimeout(() => {
            try {
              controller.enqueue(new TextEncoder().encode("}"));
              controller.close();
            } catch {
              /* already errored by the abort */
            }
          }, ms);
        },
      })
    );

describe("probe findings", () => {
  it("F2 — getResponse() with a timeout and an unread body does not keep Node.js alive, and the read stays covered", async () => {
    const before = activeTimers();
    const response = await create
      .get("https://api.test/x")
      .withFetch(stub(json({})).fetch)
      .withTimeout(60_000)
      .getResponse();
    assert.equal(activeTimers(), before, "the deadline timer is unreferenced");
    await response.getJson();

    // Unreferenced does not mean disarmed: a body that stalls after getResponse() still times out.
    const slow = await create.get("https://api.test/x").withFetch(slowBody(300)).withTimeout(50).getResponse();
    await assert.rejects(slow.getText(), { code: "TIMEOUT", message: "Request timed out after 50ms" });
  });

  it("G1 — a response interceptor that pipes the fetched body keeps the request's timeout", async () => {
    const error = await create
      .get("https://api.test/x")
      .withFetch(slowBody(300))
      .withTimeout(50)
      .withResponseInterceptor(response => new ResponseWrapper(new Response(response.raw.body!.pipeThrough(new TransformStream())), response.url, response.method))
      .getJson()
      .then(unexpected, asError);
    assert.equal(error.code, "TIMEOUT");
    assert.equal(error.message, "Request timed out after 50ms");
  });

  it("G2 — a response interceptor can rebuild the response around the fetched body stream", async () => {
    const response = await create
      .get("https://api.test/x")
      .withFetch(stub(json({ kept: true }, { status: 201 })).fetch)
      .withResponseInterceptor(response => new ResponseWrapper(new Response(response.raw.body, { status: 200 })))
      .getResponse();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.getJson(), { kept: true });
  });

  it("A5 — an error interceptor that returns something other than a RequestError or a ResponseWrapper still rejects with a RequestError", async () => {
    const fallback = new Response("fallback");
    const error = await create
      .get("https://api.test/x")
      .withFetch(stub(status(500)).fetch)
      .withErrorInterceptor((() => fallback) as never)
      .getJson()
      .then(unexpected, asError);
    assert.ok(isRequestError(error));
    assert.equal(error.code, "INTERCEPTOR");
    assert.equal(error.message, "Error interceptor failed: [object Response]");
    assert.equal(error.cause, fallback);
    assert.equal(error.status, 500, "the context of the original error is kept");

    // A returned RequestError still replaces the error, and the next interceptor receives it.
    const replacement = new RequestError("mapped", { code: "HTTP", url: "u", method: "GET" });
    const seen: RequestError[] = [];
    const mapped = await create
      .get("https://api.test/x")
      .withFetch(stub(status(500)).fetch)
      .withErrorInterceptor(() => replacement)
      .withErrorInterceptor(error => void seen.push(error))
      .getJson()
      .then(unexpected, asError);
    assert.equal(mapped, replacement);
    assert.deepEqual(seen, [replacement]);
  });

  it("A9 — a URL with credentials fails as VALIDATION, before fetch, without retries or the password in the message", async () => {
    for (const url of ["https://admin:hunter2@api.test/users", "https://:hunter2@api.test/users", "https://admin@api.test/users"]) {
      const { fetch, calls } = stub();
      const retries: number[] = [];
      const error = await create
        .get(url)
        .withFetch(fetch)
        .withRetries({ attempts: 2, delay: 0, onRetry: ({ attempt }) => void retries.push(attempt) })
        .getJson()
        .then(unexpected, asError);
      assert.equal(error.code, "VALIDATION");
      assert.equal(error.message, "Invalid URL: credentials are not allowed, use withBasicAuth()");
      assert.deepEqual([calls.length, retries], [0, []]);
    }
  });

  it("A10 — a wrapper built in an interceptor without a URL reports the request's URL and method", async () => {
    const error = await create
      .post("https://api.test/x")
      .withFetch(stub().fetch)
      .withResponseInterceptor(() => new ResponseWrapper(new Response("not json")))
      .getJson()
      .then(unexpected, asError);
    assert.equal(error.code, "PARSE");
    assert.deepEqual([error.url, error.method], ["https://api.test/x", "POST"]);

    // A wrapper that names its own URL keeps it.
    const own = await create
      .get("https://api.test/x")
      .withFetch(stub().fetch)
      .withResponseInterceptor(() => new ResponseWrapper(json({}), "https://cache.test/x", "GET"))
      .getResponse();
    assert.equal(own.url, "https://cache.test/x");
  });
});
