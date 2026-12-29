import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { buildDigestCard, signFeishuWebhook, type DigestStory } from "../src/lib/feishu.ts";
import { parseDigestLimit, runFeishuDigest, summarizeDigest } from "../src/lib/digest.ts";

const stories: DigestStory[] = [
  { id: "1", title: "Show HN: A small database", url: "https://example.com/db", points: 120, comments: 45 },
  { id: "2", title: "A note on compilers", url: "https://example.com/compilers", points: 80, comments: 12 },
];

const hnResponse = {
  hits: [
    { objectID: "101", title: "Show HN: A small database", url: "https://example.com/db", points: 120, num_comments: 45 },
    { objectID: "102", title: "A note on compilers", url: null, points: 80, num_comments: 12 },
  ],
};

test("signs the webhook using Feishu's timestamp and secret algorithm", () => {
  assert.equal(signFeishuWebhook("1599360473", "feishu-test-secret"), "7Gq8ROqhtzskcbk2fAPXpWnrRaTUDD2iIHvbmt3/cuo=");
});

test("builds a digest summary and card from stories", () => {
  const markdown = summarizeDigest(stories, "2026-12-30");
  assert.match(markdown, /Top 2 Hacker News stories for 2026-12-30/);
  assert.match(markdown, /1\. \[Show HN: A small database\]\(https:\/\/example\.com\/db\) — 120 points · 45 comments/);
  const card = buildDigestCard("2026-12-30", markdown);
  assert.equal(card.header.title.content, "Hacker News digest · 2026-12-30");
  assert.equal(card.elements[0].text.content, markdown);
});

test("parses the configured digest limit", () => {
  assert.equal(parseDigestLimit(undefined), 5);
  assert.equal(parseDigestLimit(" 8 "), 8);
  assert.throws(() => parseDigestLimit("0"), /1 to 20/);
  assert.throws(() => parseDigestLimit("21"), /1 to 20/);
  assert.throws(() => parseDigestLimit("2.5"), /1 to 20/);
});

test("fetches stories, signs the request and posts the card to the webhook", async (t) => {
  let received: { timestamp: string; sign: string; msg_type: string; card: unknown } | undefined;
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      const parsed = JSON.parse(body) as { timestamp: string; sign: string; msg_type: string; card: unknown };
      const expected = createHmac("sha256", `${parsed.timestamp}\nfeishu-test-secret`).update("").digest("base64");
      if (parsed.sign !== expected) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: 19021, msg: "sign match fail" }));
        return;
      }
      received = parsed;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: 0, msg: "success" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;

  const realFetch = globalThis.fetch;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://hn.algolia.com/")) {
      return new Response(JSON.stringify(hnResponse), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return realFetch(url, init);
  };

  const result = await runFeishuDigest({
    limit: 2,
    env: {
      FEISHU_WEBHOOK_URL: `http://127.0.0.1:${port}/open-apis/bot/v2/hook/test`,
      FEISHU_WEBHOOK_SECRET: "feishu-test-secret",
    },
    fetchImpl,
    now: () => Date.parse("2026-12-30T01:00:00Z"),
  });

  assert.equal(result.status, "sent");
  assert.equal(result.date, "2026-12-30");
  assert.equal(result.stories.length, 2);
  assert.equal(result.stories[1].url, "https://news.ycombinator.com/item?id=102");
  assert.ok(received);
  assert.equal(received.timestamp, String(Math.floor(Date.parse("2026-12-30T01:00:00Z") / 1000)));
  assert.equal(received.msg_type, "interactive");
  assert.match(JSON.stringify(received.card), /Show HN: A small database/);
});

test("preview mode summarises without calling the webhook", async () => {
  const fetchImpl: typeof fetch = async (input) => {
    assert.match(String(input), /^https:\/\/hn\.algolia\.com\//);
    return new Response(JSON.stringify(hnResponse), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const result = await runFeishuDigest({ limit: 2, dryRun: true, env: {}, fetchImpl });
  assert.equal(result.status, "preview");
  assert.equal(result.timestamp, null);
  assert.equal(result.stories.length, 2);
});

test("surfaces Feishu webhook rejections and missing configuration", async (t) => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ code: 19021, msg: "sign match fail or timestamp is not within one hour from current time" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;

  const realFetch = globalThis.fetch;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://hn.algolia.com/")) {
      return new Response(JSON.stringify(hnResponse), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return realFetch(url, init);
  };

  await assert.rejects(
    runFeishuDigest({
      limit: 2,
      env: { FEISHU_WEBHOOK_URL: `http://127.0.0.1:${port}/hook`, FEISHU_WEBHOOK_SECRET: "secret" },
      fetchImpl,
    }),
    /Feishu webhook rejected the message \(code 19021\)/,
  );
  await assert.rejects(
    runFeishuDigest({ limit: 2, env: {}, fetchImpl }),
    /Set FEISHU_WEBHOOK_URL and FEISHU_WEBHOOK_SECRET/,
  );
});
