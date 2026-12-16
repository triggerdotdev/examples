import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import {
  isRecentSupportQuestion,
  parseSupportQuestion,
  sendSupportQuestion,
  supportSignatureHeader,
} from "../src/support-question.ts";

const now = Date.parse("2026-11-27T08:00:00Z");
const event = {
  id: String(BigInt(now - 1420070400000) << 22n),
  guildId: "100000000000000002",
  channelId: "100000000000000003",
  question: "What happens for 429 with Retry-After: 15?",
};

test("normalizes support questions and discards additional fields", () => {
  assert.deepEqual(parseSupportQuestion({
    ...event,
    question: ` ${event.question} `,
    token: "excluded",
  }), event);
  assert.equal(parseSupportQuestion({ ...event, question: " " }), undefined);
  assert.equal(parseSupportQuestion({ ...event, question: "?".repeat(501) }), undefined);
  assert.equal(parseSupportQuestion({ ...event, guildId: 123 }), undefined);
  assert.equal(parseSupportQuestion({ ...event, threadId: "wrong" }), undefined);
  assert.equal(parseSupportQuestion({ ...event, threadId: event.channelId }), undefined);
});

test("an interaction can be answered only around the time it was created", () => {
  assert.equal(isRecentSupportQuestion(event.id, now), true);
  assert.equal(isRecentSupportQuestion(event.id, now + 120_001), false);
  assert.equal(isRecentSupportQuestion(event.id, now - 5_001), false);
  assert.equal(isRecentSupportQuestion("invalid", now), false);
});

test("posts the exact signed JSON and reports a rejected delivery", async (t) => {
  const config = { url: "https://webhooks.example.test/support", secret: "sample-only" };
  const transport = t.mock.method(globalThis, "fetch", async (url: string | URL | Request, options?: RequestInit) => {
    assert.equal(url, config.url);
    assert.equal(options?.method, "POST");
    assert.equal(options?.redirect, "error");
    const body = JSON.stringify(event);
    assert.equal(options?.body, body);
    const signature = createHmac("sha256", config.secret).update(body).digest("hex");
    assert.equal(new Headers(options?.headers).get(supportSignatureHeader), signature);
    return new Response(null, { status: 400 });
  });

  await assert.rejects(sendSupportQuestion(event, config), /HTTP 400/);
  assert.equal(transport.mock.callCount(), 1);
});
