import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { idempotencyKeys, logger, metadata, webhooks } from "@trigger.dev/sdk";
import { ReviewStore } from "../src/review-store.ts";
import { handleDiscordReview } from "../src/trigger/discord-review.ts";

test("registers the waiter before posting, persists a decision and updates the same card on replay", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "relay-finch-review-"));
  const database = join(directory, "review.sqlite");
  const guildId = "100000000000000002";
  const channelId = "100000000000000003";
  const reviewerId = "100000000000000004";
  const roleId = "100000000000000005";
  const messageId = "100000000000000006";
  const reviewId = String(BigInt(Date.now() - 1420070400000) << 22n);
  const request = { id: reviewId, eventType: "review.request", guildId, channelId, reporterId: reviewerId, report: "Attempt 2 arrived again after HTTP 204." };
  const steps: string[] = [];
  const env = {
    DISCORD_APPLICATION_ID: "100000000000000001",
    DISCORD_GUILD_ID: guildId,
    DISCORD_SUPPORT_CHANNEL_ID: channelId,
    DISCORD_REVIEWER_ROLE_ID: roleId,
    DISCORD_BOT_TOKEN: "test-only",
    RELAY_FINCH_REVIEW_MODE: "preview",
    RELAY_FINCH_REVIEW_DB: database,
    RELAY_FINCH_REPLY_MODE: "fixture",
  };
  const previous = Object.keys(env).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });

  t.mock.method(metadata, "set", () => metadata);
  t.mock.method(logger, "info", () => {});
  t.mock.method(idempotencyKeys, "create", async () => "stable-review-key");
  t.mock.method(webhooks.waiter, "create", async (_endpoint: unknown, options: { match: object }) => {
    steps.push("register waiter");
    assert.deepEqual(options.match, {
      "event.eventType": "review.decision",
      "event.reviewId": reviewId,
      "event.guildId": guildId,
      "event.channelId": channelId,
      "event.reviewerRoleId": roleId,
    });
    return { id: "waitpoint_demo" };
  });
  t.mock.method(webhooks.waiter, "wait", async () => {
    steps.push("resume run");
    return { ok: true, output: { deliveryId: "whd_demo", event: {
      id: "100000000000000007", eventType: "review.decision", guildId, channelId, reviewId, reviewerId,
      reviewerRoleId: roleId, decision: "approve",
    } } };
  });
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    const channelUrl = `https://discord.com/api/v10/channels/${channelId}/messages`;
    if (options.method === "POST") {
      assert.equal(url, channelUrl);
      steps.push("post review");
      return Response.json({ id: messageId });
    }
    assert.equal(url, `${channelUrl}/${messageId}`);
    assert.equal(options.method, "PATCH");
    const body = JSON.parse(String(options.body));
    assert.equal(body.embeds[0].author.name, "Preview approved");
    assert.deepEqual(body.components, []);
    steps.push("update review");
    return Response.json({ id: messageId });
  });

  await handleDiscordReview(request, "DEVELOPMENT");
  assert.deepEqual(steps, ["register waiter", "post review", "resume run", "update review"]);
  const store = new ReviewStore(database);
  assert.equal(store.get(reviewId)?.status, "approved");
  assert.equal(store.get(reviewId)?.reviewerId, reviewerId);
  assert.equal(store.get(reviewId)?.writeAttempted, false);
  store.close();

  await handleDiscordReview(request, "DEVELOPMENT");
  assert.deepEqual(steps, ["register waiter", "post review", "resume run", "update review", "update review"]);
});
