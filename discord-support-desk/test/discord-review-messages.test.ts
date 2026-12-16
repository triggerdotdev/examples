import assert from "node:assert/strict";
import { test } from "node:test";
import {
  finishDiscordReview,
  parseDiscordReviewButton,
  postDiscordReview,
} from "../src/discord-review-messages.ts";

const channelId = "100000000000000002";
const reviewId = "100000000000000003";
const messageId = "100000000000000004";

test("parses only the two actions for an exact review ID", () => {
  assert.deepEqual(parseDiscordReviewButton(`rf-review:approve:${reviewId}`), { reviewId, decision: "approve" });
  assert.deepEqual(parseDiscordReviewButton(`rf-review:reject:${reviewId}`), { reviewId, decision: "reject" });
  assert.equal(parseDiscordReviewButton(`other:approve:${reviewId}`), undefined);
  assert.equal(parseDiscordReviewButton(`rf-review:close:${reviewId}`), undefined);
  assert.equal(parseDiscordReviewButton(`rf-review:approve:${reviewId}:extra`), undefined);
  assert.equal(parseDiscordReviewButton("rf-review:approve:invalid"), undefined);
});

test("posts a complete draft with non-pinging buttons and edits the same message to the result", async (t) => {
  const previousToken = process.env.DISCORD_BOT_TOKEN;
  process.env.DISCORD_BOT_TOKEN = "fake-review-bot-token";
  t.after(() => {
    if (previousToken === undefined) delete process.env.DISCORD_BOT_TOKEN;
    else process.env.DISCORD_BOT_TOKEN = previousToken;
  });

  const transport = t.mock.method(globalThis, "fetch", async () => Response.json({ id: messageId }));
  const draft = { title: "Duplicate retries", body: "**Observed**\nTwo attempt 2 deliveries.\n\n**Expected**\nDelivery ends after 204.\n\n**Sources**\n- Retry guide" };
  const issueUrl = "https://github.com/relay-finch/test-support/issues/1";

  assert.equal(await postDiscordReview(channelId, reviewId, draft), messageId);
  await finishDiscordReview(channelId, messageId, { status: "filed", issueUrl }, draft);
  await assert.rejects(postDiscordReview(channelId, reviewId, { ...draft, body: "x".repeat(2_000) }), /full review draft/);
  assert.equal(transport.mock.callCount(), 2);

  const [post, edit] = transport.mock.calls.map((call) => call.arguments);
  assert.equal(post[0], `https://discord.com/api/v10/channels/${channelId}/messages`);
  assert.equal(post[1]?.method, "POST");
  const create = JSON.parse(String(post[1]?.body));
  assert.equal(create.embeds[0].title, draft.title);
  assert.deepEqual(create.embeds[0].fields, [
    { name: "Observed", value: "Two attempt 2 deliveries." },
    { name: "Expected", value: "Delivery ends after 204." },
    { name: "Sources", value: "- Retry guide" },
  ]);
  assert.equal(create.nonce, reviewId);
  assert.equal(create.enforce_nonce, true);
  assert.deepEqual(create.allowed_mentions, { parse: [] });
  assert.equal(create.components[0].components[0].custom_id, `rf-review:approve:${reviewId}`);
  assert.equal(create.components[0].components[1].custom_id, `rf-review:reject:${reviewId}`);

  assert.equal(edit[0], `https://discord.com/api/v10/channels/${channelId}/messages/${messageId}`);
  assert.equal(edit[1]?.method, "PATCH");
  const update = JSON.parse(String(edit[1]?.body));
  assert.equal(update.flags, 0);
  assert.equal(update.embeds[0].url, issueUrl);
  assert.match(update.embeds[0].author.name, /GitHub #1/);
  assert.deepEqual(update.embeds[0].fields, create.embeds[0].fields);
  assert.deepEqual(update.allowed_mentions, { parse: [] });
  assert.deepEqual(update.components[0].components, [
    { type: 2, style: 5, label: "View issue on GitHub", url: issueUrl },
  ]);
});

test("falls back to a readable message with the issue link if Discord denies embed permissions", async (t) => {
  const previousToken = process.env.DISCORD_BOT_TOKEN;
  process.env.DISCORD_BOT_TOKEN = "fake-review-bot-token";
  t.after(() => {
    if (previousToken === undefined) delete process.env.DISCORD_BOT_TOKEN;
    else process.env.DISCORD_BOT_TOKEN = previousToken;
  });
  const transport = t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body));
    if (payload.embeds.length) return Response.json({ code: 50013 }, { status: 403 });
    assert.equal(payload.flags, 4);
    assert.match(payload.content, /github\.com\/relay-finch\/test-support\/issues\/1/);
    assert.match(payload.content, /Response was HTTP 204/);
    assert.deepEqual(payload.allowed_mentions, { parse: [] });
    return Response.json({ id: messageId });
  });
  await finishDiscordReview(channelId, messageId, {
    status: "filed", issueUrl: "https://github.com/relay-finch/test-support/issues/1",
  }, { title: "Duplicate delivery", body: "Response was HTTP 204." });
  assert.equal(transport.mock.callCount(), 2);
});
