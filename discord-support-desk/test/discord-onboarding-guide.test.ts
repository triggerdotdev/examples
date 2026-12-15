import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import event from "../fixtures/discord-application-authorized.json" with { type: "json" };
import target from "../fixtures/support-target.json" with { type: "json" };
import { completeDiscordOnboarding } from "../src/discord-onboarding-guide.ts";

const authorization = event.event.timestamp;
const commandId = "100000000000000009";
const messageId = "100000000000000010";

function fixtureDatabase(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "relay-finch-onboarding-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "onboarding.sqlite");
}

test("registers only /ask, posts a sourced preview of open issues, and reuses the message on replay", async (t) => {
  const path = fixtureDatabase(t);
  for (const [name, value] of Object.entries({ GITHUB_OWNER: "example", GITHUB_REPO: "finch", GITHUB_TOKEN: "fake" })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }

  const transport = t.mock.method(globalThis, "fetch", async (input: URL | string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === "api.github.com") {
      assert.equal(init?.method, "GET");
      assert.equal(url.pathname, "/repos/example/finch/issues");
      assert.equal(url.searchParams.get("state"), "open");
      return Response.json([
        { number: 2, title: "A pull request", pull_request: {} },
        { number: 1, title: "Retry after a 204" },
      ]);
    }
    assert.equal(url.hostname, "discord.com");
    assert.equal(init?.method, "POST");
    const body = JSON.parse(String(init?.body));
    if (url.pathname.endsWith("/commands")) {
      assert.equal(url.pathname, `/api/v10/applications/${target.applicationId}/guilds/${target.guildId}/commands`);
      assert.equal(body.name, "ask");
      assert.equal(body.options[0].name, "question");
      return Response.json({ id: commandId });
    }
    assert.equal(url.pathname, `/api/v10/channels/${target.channelId}/messages`);
    assert.equal(body.enforce_nonce, true);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.equal(body.embeds[0].title, "Relay Finch support is ready");
    assert.match(body.embeds[0].fields[0].value, /docs\/product\/signing\.md/);
    assert.match(body.embeds[0].fields[1].value, /github\.com\/example\/finch\/issues\/1/);
    assert.doesNotMatch(body.embeds[0].fields[1].value, /pull request/);
    return Response.json({ id: messageId });
  });

  assert.deepEqual(await completeDiscordOnboarding(target, authorization, "test-token", path), {
    status: "onboarded", commandId, messageId, openIssuesShown: 1,
  });
  assert.deepEqual(await completeDiscordOnboarding(target, authorization, "test-token", path), {
    status: "already-onboarded", commandId, messageId,
  });
  assert.equal(transport.mock.callCount(), 3);
});

test("reuses the Discord nonce when a guide post loses its response", async (t) => {
  const path = fixtureDatabase(t);
  const nonces: string[] = [];
  let registrations = 0;
  t.mock.method(globalThis, "fetch", async (input: URL | string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === "api.github.com") return Response.json([]);
    if (url.pathname.endsWith("/commands")) {
      registrations++;
      return Response.json({ id: commandId });
    }
    nonces.push(JSON.parse(String(init?.body)).nonce);
    if (nonces.length === 1) throw new TypeError("The connection closed");
    return Response.json({ id: messageId });
  });

  await assert.rejects(completeDiscordOnboarding(target, authorization, "test-token", path), /connection closed/);
  assert.equal((await completeDiscordOnboarding(target, authorization, "test-token", path)).messageId, messageId);
  assert.equal(nonces.length, 2);
  assert.equal(nonces[0], nonces[1]);
  assert.equal(registrations, 1);
});
