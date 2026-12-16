import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { answerSupportQuestion } from "../src/relay-finch-answer.ts";

test("answers the rate-limit fixture and cites the documented retry example", () => {
  const answer = answerSupportQuestion("What happens when my receiver returns 429 with `Retry-After: 15`?");
  const docs = readFileSync(new URL("../docs/product/retries.md", import.meta.url), "utf8");
  const heading = docs.split("\n")[0]?.slice(2);

  assert.equal(answer.source, `${heading} (docs/product/retries.md)`);
  assert.ok(docs.includes("eligible to send 15 seconds after the `429`"));
  assert.ok(docs.includes("Both requests should carry the same delivery ID"));
  assert.match(answer.text, /waits 15 seconds/);
  assert.match(answer.text, /same `X-Relay-Finch-Delivery` ID/);
  assert.ok(answer.text.includes(answer.source));
  assert.deepEqual(answerSupportQuestion("Does a 429 with retry after 15 seconds keep its delivery ID?"), answer);
});

test("asks a follow-up when a question does not match the retry fixture", () => {
  const questions = [
    "Do you support single sign-on?",
    "What happens for a 429 and Retry-After: 150?",
    "Can a 429 retry after 15 minutes?",
    "What happens for a 503 and Retry-After: 15?",
  ];

  for (const question of questions) {
    const answer = answerSupportQuestion(question);
    assert.equal(answer.source, undefined);
    assert.match(answer.text, /what HTTP status and `Retry-After` value/);
  }
});
