import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ReviewStore } from "../src/review-store.ts";

const draft = { title: "Duplicate delivery attempt", body: "Attempt 2 was received twice after a 204." };
const issue = { number: 7, url: "https://github.com/example/relay-finch/issues/7" };

test("keeps a review draft and its message stable across replays", (t) => {
  const store = new ReviewStore(":memory:");
  t.after(() => store.close());

  assert.deepEqual(store.create("retry-1", draft), {
    id: "retry-1", draft, status: "pending", writeAttempted: false,
  });
  assert.throws(() => store.create("retry-1", { ...draft, body: "A different draft" }), /different draft/);

  const withMessage = store.recordMessage("retry-1", "message-1");
  assert.equal(withMessage?.messageId, "message-1");
  assert.deepEqual(store.recordMessage("retry-1", "message-1"), withMessage);
  assert.throws(() => store.recordMessage("retry-1", "message-2"), /different Discord message/);
  assert.deepEqual(store.create("retry-1", draft), withMessage);
});

test("rejects filing and reservation for pending, rejected, expired or unknown reviews", (t) => {
  const store = new ReviewStore(":memory:");
  t.after(() => store.close());

  for (const decision of ["rejected", "expired"] as const) {
    store.create(decision, draft);
    assert.equal(store.reserveIssueWrite(decision), false);
    assert.equal(store.markFiled(decision, issue)?.status, "pending");
    assert.equal(store.decide(decision, decision)?.status, decision);
    assert.equal(store.decide(decision, "approved")?.status, decision);
    assert.equal(store.reserveIssueWrite(decision), false);
    assert.equal(store.markFiled(decision, issue)?.status, decision);
  }

  assert.equal(store.decide("missing", "approved"), undefined);
  assert.equal(store.recordMessage("missing", "message-1"), undefined);
  assert.equal(store.reserveIssueWrite("missing"), false);
  assert.equal(store.markFiled("missing", issue), undefined);
});

test("competing connections preserve one decision, one write reservation and the filed issue", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "relay-finch-reviews-"));
  const path = join(directory, "reviews.sqlite");
  const first = new ReviewStore(path);
  const second = new ReviewStore(path);
  t.after(() => {
    first.close();
    second.close();
    rmSync(directory, { recursive: true });
  });

  first.create("retry-1", draft);
  assert.equal(first.get("retry-1")?.status, "pending");
  assert.equal(second.get("retry-1")?.status, "pending");

  const approved = first.decide("retry-1", "approved", "reviewer-1");
  assert.equal(approved?.status, "approved");
  assert.equal(approved?.reviewerId, "reviewer-1");
  assert.deepEqual(second.decide("retry-1", "rejected", "reviewer-2"), approved);
  assert.deepEqual(second.decide("retry-1", "approved", "reviewer-3"), approved);
  assert.equal(second.reserveIssueWrite("retry-1"), true);
  assert.equal(first.reserveIssueWrite("retry-1"), false);
  assert.equal(first.get("retry-1")?.writeAttempted, true);

  const filed = first.markFiled("retry-1", issue);
  assert.equal(filed?.status, "filed");
  assert.deepEqual(filed?.issue, issue);
  assert.deepEqual(second.markFiled("retry-1", issue), filed);
  assert.throws(() => second.markFiled("retry-1", { ...issue, number: 8 }), /different filed issue/);
  assert.deepEqual(second.decide("retry-1", "approved"), filed);

  const reopened = new ReviewStore(path);
  try {
    assert.deepEqual(reopened.get("retry-1"), filed);
  } finally {
    reopened.close();
  }
});
