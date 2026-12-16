import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { MessageFlags, PermissionFlagsBits, type ButtonInteraction, type ChatInputCommandInteraction } from "discord.js";
import { handleAsk, handleReviewButton } from "../scripts/discord-bot.ts";

test("forwards an /ask thread only when it belongs to the configured channel and the bot can reply", async (t) => {
  const target = {
    applicationId: "100000000000000001",
    guildId: "100000000000000002",
    channelId: "100000000000000003",
  };
  const threadId = "100000000000000004";
  const id = "100000000000000005";
  const webhook = { url: "https://trigger.example.test/discord", secret: "fake-test-secret" };
  const transport = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  const reply = t.mock.fn(async () => undefined);
  const question = "What happens when I send it again?";
  const interaction = (parentId: string, canSend: boolean) => ({
    id,
    guildId: target.guildId,
    channelId: threadId,
    channel: { id: threadId, isThread: () => true, parentId },
    appPermissions: { has: (permission: bigint) => permission === PermissionFlagsBits.SendMessagesInThreads && canSend },
    options: { getString: () => question },
    reply,
    deferReply: async () => undefined,
    editReply: async () => undefined,
  }) as unknown as ChatInputCommandInteraction;

  await handleAsk(interaction("100000000000000009", true), target, webhook, "model");
  await handleAsk(interaction(target.channelId, false), target, webhook, "model");
  assert.equal(reply.mock.callCount(), 2);
  assert.equal(transport.mock.callCount(), 0);

  await handleAsk(interaction(target.channelId, true), target, webhook, "model");
  assert.equal(transport.mock.callCount(), 1);
  const [, request] = transport.mock.calls[0].arguments;
  const body = String(request?.body);
  assert.equal(new Headers(request?.headers).get("x-webhook-signature"),
    createHmac("sha256", webhook.secret).update(body).digest("hex"));
  assert.deepEqual(JSON.parse(body), { id, guildId: target.guildId, channelId: target.channelId, question, mode: "model", threadId });
});

test("forwards a signed review decision only when the member has the configured role", async (t) => {
  const target = {
    applicationId: "100000000000000001",
    guildId: "100000000000000002",
    channelId: "100000000000000003",
  };
  const reviewId = "100000000000000004";
  const userId = "100000000000000005";
  const roleId = "100000000000000006";
  const interactionId = "100000000000000007";
  const webhook = { url: "https://trigger.example.test/discord", secret: "fake-review-secret" };
  const transport = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  const reply = t.mock.fn(async (_options: { content: string; flags: MessageFlags }) => undefined);
  const deferReply = t.mock.fn(async () => undefined);
  const editReply = t.mock.fn(async () => undefined);
  const interaction = (roles: string[] | { cache: Map<string, unknown> }) => ({
    id: interactionId,
    guildId: target.guildId,
    channelId: target.channelId,
    customId: `rf-review:approve:${reviewId}`,
    guild: { ownerId: userId },
    user: { id: userId },
    client: { user: { id: target.applicationId } },
    message: { author: { id: target.applicationId } },
    member: { roles },
    memberPermissions: { has: () => true },
    reply,
    deferReply,
    editReply,
  }) as unknown as ButtonInteraction;

  await handleReviewButton(interaction([target.guildId]), target, webhook, roleId);
  assert.equal(transport.mock.callCount(), 0);
  assert.equal(deferReply.mock.callCount(), 0);
  assert.deepEqual(reply.mock.calls[0].arguments[0], {
    content: "You need the configured reviewer role to decide this report.",
    flags: MessageFlags.Ephemeral,
  });

  await handleReviewButton(interaction({ cache: new Map([[roleId, {}]]) }), target, webhook, roleId);
  assert.equal(reply.mock.callCount(), 1);
  assert.equal(deferReply.mock.callCount(), 1);
  assert.equal(editReply.mock.callCount(), 1);
  assert.equal(transport.mock.callCount(), 1);

  const [url, request] = transport.mock.calls[0].arguments;
  const body = String(request?.body);
  assert.equal(url, webhook.url);
  assert.equal(new Headers(request?.headers).get("x-webhook-signature"),
    createHmac("sha256", webhook.secret).update(body).digest("hex"));
  assert.deepEqual(JSON.parse(body), {
    eventType: "review.decision",
    id: interactionId,
    guildId: target.guildId,
    channelId: target.channelId,
    reviewId,
    reviewerId: userId,
    reviewerRoleId: roleId,
    decision: "approve",
  });
});
