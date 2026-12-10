import assert from "node:assert/strict";
import test from "node:test";
import { checkRelease, ReleaseCheckFailed } from "../src/release-check.ts";

const staging = "https://staging.example.com/release";
const payload = { url: staging, marker: "Release 42" };

const config = (fetcher: typeof fetch) => ({
  apiKey: "fixture",
  hostname: "staging.example.com",
  fetcher,
});

test("sends the key only to StaticBox and returns the page status", async () => {
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, "https://staticbox.co/api/browser/read");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer fixture");
    assert.equal(init?.redirect, "error");
    assert.equal(JSON.parse(String(init?.body)).url, staging);
    return Response.json({ url: staging, status: 200, content: "Release 42 is deployed" });
  };

  assert.deepEqual(await checkRelease(payload, config(fetcher)), { httpStatus: 200 });
});

test("rejects a different requested hostname before calling StaticBox", async () => {
  const fetcher = async () => assert.fail("StaticBox should not be called");
  await assert.rejects(
    checkRelease({ ...payload, url: "https://staging.example.com@other.example/" }, config(fetcher)),
    ReleaseCheckFailed,
  );
});

test("rejects an unexpected final hostname, unsuccessful status or absent marker", async () => {
  for (const body of [
    { url: "https://other.example/", status: 200, content: "Release 42" },
    { url: staging, status: 503, content: "Release 42" },
    { url: staging, status: 200, content: "Release 41" },
  ]) {
    await assert.rejects(
      checkRelease(payload, config(async () => Response.json(body))),
      ReleaseCheckFailed,
    );
  }
});

test("exposes no private response text for a rejected authorization or temporary outage", async () => {
  for (const status of [401, 503]) {
    await assert.rejects(
      checkRelease(payload, config(async () => new Response("private details", { status }))),
      { message: "StaticBox returned HTTP " + status + "." },
    );
  }
});

test("keeps an interrupted response retryable and sanitizes malformed JSON", async () => {
  const interrupted = new TypeError("The response stream was interrupted");
  const brokenBody = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(interrupted);
    },
  });
  await assert.rejects(
    checkRelease(payload, config(async () => new Response(brokenBody))),
    (error) => error === interrupted,
  );
  await assert.rejects(
    checkRelease(payload, config(async () => new Response("a private malformed response"))),
    (error) =>
      error instanceof ReleaseCheckFailed &&
      error.message === "StaticBox did not return a usable page response.",
  );
});
