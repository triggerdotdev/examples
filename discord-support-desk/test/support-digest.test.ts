import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { buildDiscordDigestCard } from "../src/discord-digest-card.ts";
import { openSupportDatabase, ReviewStore } from "../src/review-store.ts";
import { publishSupportDigest, recordSupportQuestion, summarizeSupportDigest } from "../src/support-digest.ts";

const target = { applicationId: "100000000000000001", guildId: "100000000000000002", channelId: "100000000000000003" };
const start = new Date("2026-11-23");
const end = new Date("2026-11-30");

function interaction(date: string, sequence = 0) {
  return String((BigInt(Date.parse(date) - 1420070400000) << 22n) + BigInt(sequence));
}

function useDatabase(t: TestContext) {
  const backup = process.env.RELAY_FINCH_REVIEW_DB;
  const folder = mkdtempSync(join(tmpdir(), "relay-finch-digest-"));
  process.env.RELAY_FINCH_REVIEW_DB = join(folder, "support.sqlite");
  t.after(() => {
    if (backup === undefined) delete process.env.RELAY_FINCH_REVIEW_DB;
    else process.env.RELAY_FINCH_REVIEW_DB = backup;
    rmSync(folder, { recursive: true, force: true });
  });
}

test("counts unique, in-range questions and persists topics without copying their text", (t) => {
  useDatabase(t);
  const retry = interaction("2026-11-23");
  recordSupportQuestion(target, retry, "Retry after a 429 with a private example");
  recordSupportQuestion(target, retry, "Retry after a 429 with a private example");
  recordSupportQuestion(target, interaction("2026-11-27"), "How many retries?");
  recordSupportQuestion(target, interaction("2026-11-28"), "Verify the signature?");
  recordSupportQuestion(target, interaction("2026-11-30"), "Anything about 429?");
  recordSupportQuestion({ ...target, channelId: "other" }, interaction("2026-11-27", 2), "Will it retry?");
  recordSupportQuestion(target, interaction("2026-11-22"), "Will it retry?");

  const result = summarizeSupportDigest(target, start, end);
  assert.equal(result.questionCount, 3);
  assert.deepEqual(result.recurringQuestions, [{ question: "Retry timing and attempts", count: 2 }]);
  const db = openSupportDatabase();
  try {
    assert.deepEqual(Object.keys(db.prepare("SELECT * FROM support_question_topics LIMIT 1").get()!), [
      "interaction_id", "guild_id", "channel_id", "asked_at_ms", "topic",
    ]);
    assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM support_question_topics").all()), /private example/);
  } finally {
    db.close();
  }
});

test("selects actionable reviews and unique filed issues using the filing time when known", (t) => {
  useDatabase(t);
  const destination = (mode: string, guild = target.guildId) => JSON.stringify([mode, guild, target.channelId, "role", "example", "relay-finch"]);
  const active = new ReviewStore();
  const issue = { number: 1, url: "https://github.com/example/relay-finch/issues/1" };
  const legacyIssue = { number: 2, url: "https://github.com/example/relay-finch/issues/2" };
  const draft = (title: string) => ({ title, body: "Synthetic report" });
  try {
    active.create(interaction("2026-11-21"), draft("Older pending"), destination("github"));
    active.create(interaction("2026-11-23", 2), draft("Wrong guild"), destination("github", "other"));
    active.create(interaction("2026-11-23", 3), draft("Previously approved"), destination("preview"));
    active.decide(interaction("2026-11-23", 3), "approved");
    active.create(interaction("2026-11-24"), draft("Rejected report"), destination("github"));
    active.decide(interaction("2026-11-24"), "rejected");
    for (const id of [interaction("2026-11-22"), interaction("2026-11-25")]) {
      active.create(id, draft("Duplicate delivery"), destination("github"));
      active.decide(id, "approved");
      active.markFiled(id, issue, start.getTime());
    }
    const oldId = interaction("2026-11-26");
    active.create(oldId, draft("Legacy issue"), destination("github"));
    active.decide(oldId, "approved");
    active.markFiled(oldId, legacyIssue, start.getTime());
    const db = openSupportDatabase();
    db.prepare("DELETE FROM review_filing_times WHERE review_id = ?").run(oldId);
    db.close();
  } finally {
    active.close();
  }

  const summary = summarizeSupportDigest(target, start, end);
  assert.equal(summary.reportCount, 4);
  assert.equal(summary.unresolvedCount, 1);
  assert.deepEqual(summary.unresolvedReports, [{ title: "Older pending", status: "pending" }]);
  assert.equal(summary.filedCount, 2);
  const body = buildDiscordDigestCard(summary, "2026-11-23", "2026-11-30");
  assert.match(body.fields?.[2].value ?? "", /\[#1 Duplicate delivery\]\(https:\/\/github\.com\/example\/relay-finch\/issues\/1\)/);
});

test("a repeated publish keeps the same Discord message and sends one embed", async (t) => {
  useDatabase(t);
  const messageId = "100000000000000019";
  const transport = t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    assert.equal(url, `https://discord.com/api/v10/channels/${target.channelId}/messages`);
    const payload = JSON.parse(String(init?.body));
    assert.deepEqual(payload.allowed_mentions, { parse: [] });
    assert.equal(payload.enforce_nonce, true);
    assert.equal(payload.embeds[0].title, "Relay Finch support digest");
    return Response.json({ id: messageId });
  });
  const summary = summarizeSupportDigest(target, start, end);
  assert.deepEqual(await publishSupportDigest(target, "fake", summary, "2026-11-23", "2026-11-30"), { status: "posted", messageId });
  assert.deepEqual(await publishSupportDigest(target, "fake", summary, "2026-11-23", "2026-11-30"), { status: "already-posted", messageId });
  assert.equal(transport.mock.callCount(), 1);
});
