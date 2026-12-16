import { mockChatAgent } from "@trigger.dev/sdk/ai/test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { formatRelayFinchModelReply } from "../src/relay-finch-model-reply.ts";
import { openSupportDatabase } from "../src/review-store.ts";
import { createRelayFinchAgent } from "../src/trigger/relay-finch-agent.ts";

test("model replies use catalog citations and fall back when the citation is invalid", () => {
  const multiSource = formatRelayFinchModelReply("Use the delivery headers.\nSources: retries, signing, retries");
  assert.deepEqual(multiSource.sources, [
    "Retries and duplicate deliveries (docs/product/retries.md)",
    "Verify Relay Finch deliveries (docs/product/signing.md)",
  ]);

  for (const text of ["Unsupported claim", "Unsupported claim\nSources: none", "Unsupported claim\nSources: retries, invented"]) {
    const reply = formatRelayFinchModelReply(text);
    assert.deepEqual(reply.sources, []);
    assert.match(reply.text, /What setup step/);
  }
});

test("the model-backed Discord connector uses previous context on a cited thread follow-up", { timeout: 10_000 }, async (t) => {
  const guildId = "100000000000000002";
  const channelId = "100000000000000003";
  const threadId = "100000000000000004";
  const messageId = "100000000000000005";
  const interactionId = String(BigInt(Date.now() - 1420070400000) << 22n);
  const followUpId = String(BigInt(interactionId) + 1n);
  const question = "Does a 429 with Retry-After: 47 keep its delivery ID?";
  const followUp = "How many seconds did I say, and does the retry keep the ID?";
  const firstReply = "Relay Finch waits 47 seconds and retries with the same delivery ID if an attempt remains.";
  const secondReply = "You specified 47 seconds. The retry keeps the delivery ID.";
  const folder = mkdtempSync(join(tmpdir(), "relay-finch-agent-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const env = {
    DISCORD_APPLICATION_ID: "100000000000000001",
    DISCORD_GUILD_ID: guildId,
    DISCORD_SUPPORT_CHANNEL_ID: channelId,
    DISCORD_BOT_TOKEN: "test-discord-token",
    RELAY_FINCH_REPLY_MODE: "model",
    AI_GATEWAY_API_KEY: "test-gateway-key",
    RELAY_FINCH_REVIEW_DB: join(folder, "support.sqlite"),
  };
  const previousEnv = Object.keys(env).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const discordUrl = `https://discord.com/api/v10/channels/${threadId}/messages`;
  const transport = t.mock.method(globalThis, "fetch", async (url: string | URL | Request, options?: RequestInit) => {
    assert.equal(url, discordUrl);
    assert.equal(options?.method, "POST");
    return Response.json({ id: messageId });
  });

  const usage = {
    inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 10, text: 10, reasoning: undefined },
  };
  const model = new MockLanguageModelV4({
    doStream: [firstReply, secondReply].flatMap((reply, index) => [
      {
        stream: simulateReadableStream({ chunks: [
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId: `read-guides-${index}`, toolName: "readRelayFinchDocs", input: "{}" },
          { type: "finish", finishReason: { unified: "tool-calls", raw: "tool-calls" }, usage },
        ] }),
      },
      {
        stream: simulateReadableStream({ chunks: [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "reply" },
          { type: "text-delta", id: "reply", delta: `${reply}\nSources: retries` },
          { type: "text-end", id: "reply" },
          { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
        ] }),
      },
    ]),
  });

  const harness = mockChatAgent(createRelayFinchAgent(() => model), { chatId: "test-discord-question" });
  try {
    await harness.sendChannelEvent({
      connectorId: "discord-questions",
      event: { id: interactionId, guildId, channelId, threadId, question, mode: "model" },
    });
    await harness.sendChannelEvent({
      connectorId: "discord-questions",
      event: { id: followUpId, guildId, channelId, threadId, question: followUp, mode: "model" },
    });

    assert.equal(model.doStreamCalls.length, 4);
    assert.equal(model.doStreamCalls[0].reasoning, "none");
    assert.deepEqual(model.doStreamCalls[0].toolChoice, { type: "tool", toolName: "readRelayFinchDocs" });
    assert.deepEqual(model.doStreamCalls[1].toolChoice, { type: "none" });
    assert.ok(JSON.stringify(model.doStreamCalls[0].prompt).includes(question));
    assert.ok(JSON.stringify(model.doStreamCalls[1].prompt).includes("rf_delivery_demo"));
    const followUpPrompt = JSON.stringify(model.doStreamCalls[2].prompt);
    assert.ok(followUpPrompt.includes(question));
    assert.ok(followUpPrompt.includes(firstReply));
    assert.ok(followUpPrompt.includes(followUp));
    assert.equal(transport.mock.callCount(), 2);

    const outbound = transport.mock.calls.map(({ arguments: [, request] }) => JSON.parse(String(request?.body)));
    assert.deepEqual(outbound, [firstReply, secondReply].map((reply, index) => ({
      content: `${reply}\n\n**Sources**\n- Retries and duplicate deliveries (docs/product/retries.md)`,
      allowed_mentions: { parse: [] },
      nonce: index === 0 ? interactionId : followUpId,
      enforce_nonce: true,
    })));
    const db = openSupportDatabase();
    try {
      assert.deepEqual(
        db.prepare("SELECT interaction_id FROM support_question_topics ORDER BY interaction_id").all()
          .map((row) => row.interaction_id),
        [interactionId, followUpId],
      );
    } finally {
      db.close();
    }
  } finally {
    await harness.close();
  }
});
