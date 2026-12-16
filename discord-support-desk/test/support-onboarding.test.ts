import assert from "node:assert/strict";
import { test } from "node:test";
import event from "../fixtures/discord-application-authorized.json" with { type: "json" };
import target from "../fixtures/support-target.json" with { type: "json" };
import { planSupportOnboarding, readSupportTarget } from "../src/support-onboarding.ts";

test("plans onboarding for the matching application and guild", () => {
  const expected = {
    status: "ready",
    authorizedAt: event.event.timestamp,
    guildId: target.guildId,
    supportChannelId: target.channelId,
    command: "/ask",
    product: "Relay Finch",
  };

  assert.deepEqual(planSupportOnboarding(event, target), expected);
  assert.deepEqual(planSupportOnboarding(event, target), expected);
});

test("ignores PING and unrelated event types", () => {
  const deauthorized = structuredClone(event);
  deauthorized.event.type = "APPLICATION_DEAUTHORIZED";

  for (const payload of [{ type: 0 }, deauthorized, null]) {
    assert.deepEqual(planSupportOnboarding(payload, target), {
      status: "ignored",
      reason: "not-an-authorization-event",
    });
  }
});

test("ignores a user install even when the payload includes the target guild", () => {
  const userInstall = structuredClone(event);
  userInstall.event.data.integration_type = 1;
  assert.deepEqual(planSupportOnboarding(userInstall, target), {
    status: "ignored",
    reason: "not-a-guild-install",
  });
});

test("ignores a malformed guild authorization", () => {
  const malformed = structuredClone(event);
  malformed.event.data.guild.id = "invalid";
  assert.deepEqual(planSupportOnboarding(malformed, target), {
    status: "ignored",
    reason: "invalid-authorization-data",
  });
});

test("ignores authorizations for another application or guild", () => {
  const otherId = "100000000000000099";
  assert.deepEqual(planSupportOnboarding({ ...event, application_id: otherId }, target), {
    status: "ignored",
    reason: "different-application",
  });
  assert.deepEqual(planSupportOnboarding(event, { ...target, guildId: otherId }), {
    status: "ignored",
    reason: "different-guild",
  });
});

test("requires all three snowflake IDs before planning onboarding", () => {
  const env = {
    DISCORD_APPLICATION_ID: target.applicationId,
    DISCORD_GUILD_ID: target.guildId,
    DISCORD_SUPPORT_CHANNEL_ID: target.channelId,
  };
  assert.deepEqual(readSupportTarget(env), target);

  const incomplete = readSupportTarget({ ...env, DISCORD_SUPPORT_CHANNEL_ID: "#test" });
  assert.equal(incomplete, undefined);
  assert.deepEqual(planSupportOnboarding(event, incomplete), {
    status: "ignored",
    reason: "target-not-configured",
  });
});
