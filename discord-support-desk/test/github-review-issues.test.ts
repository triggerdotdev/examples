import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  createGitHubReviewIssue,
  findGitHubReviewIssue,
  findRelatedGitHubIssues,
  GitHubIssueWriteUncertainError,
  readGitHubReviewConfig,
} from "../src/github-review-issues.ts";

const config = { owner: "relay-finch", repo: "support-fixture", token: "test-token" };
const issueUrl = "https://api.github.com/repos/relay-finch/support-fixture/issues";
const draft = { reviewId: "review-7", title: "Duplicate 429 retry", body: "Return 429 on attempt 1." };
const issue = { number: 17, title: draft.title };
const summary = { ...issue, url: "https://github.com/relay-finch/support-fixture/issues/17" };
const marker = `<!-- relay-finch-review:${createHash("sha256").update(draft.reviewId).digest("hex")} -->`;

test("requires a token and a single repository target", () => {
  const env = { GITHUB_OWNER: config.owner, GITHUB_REPO: config.repo, GITHUB_TOKEN: config.token };
  assert.deepEqual(readGitHubReviewConfig(env), config);
  for (const repo of ["", "..", "owner/other-repo", "repo?query=1", "repo%2ftarget"]) {
    assert.equal(readGitHubReviewConfig({ ...env, GITHUB_REPO: repo }), undefined);
  }
  assert.equal(readGitHubReviewConfig({ ...env, GITHUB_TOKEN: "" }), undefined);
});

test("returns relevant issue summaries from the configured repository only", async () => {
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin + url.pathname, issueUrl);
    assert.equal(url.searchParams.get("state"), "all");
    assert.equal(url.searchParams.get("sort"), "updated");
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    return Response.json([
      { number: 4, title: "Other issue", body: "This does not mention the subject." },
      { number: 9, title: "Delivery status", body: "Retry failed after a 429." },
      { number: 10, title: "429 retry fixes", pull_request: {} },
      { ...issue, state: "closed", body: "This is a private description." },
    ]);
  };

  assert.deepEqual(await findRelatedGitHubIssues(config, "429 retry", fetcher), [
    summary,
    { number: 9, title: "Delivery status", url: "https://github.com/relay-finch/support-fixture/issues/9" },
  ]);
});

test("returns a marked closed issue found during pagination without posting another one", async () => {
  const pages: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(init?.method, "GET");
    const url = new URL(String(input));
    assert.equal(url.origin + url.pathname, issueUrl);
    const page = url.searchParams.get("page") ?? "";
    pages.push(page);
    if (page === "1") {
      return Response.json([], { headers: { link: `<${issueUrl}?page=2>; rel="next"` } });
    }
    return Response.json([{ ...issue, state: "closed", body: `Report\r\n\r\n${marker}` }]);
  };

  assert.deepEqual(await createGitHubReviewIssue(config, draft, fetcher), summary);
  assert.deepEqual(pages, ["1", "2"]);
});

test("writes one issue with the approved title, description, and stable marker", async () => {
  const methods: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    methods.push(init?.method ?? "");
    if (init?.method === "GET") return Response.json([]);

    assert.equal(String(input), issueUrl);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-token");
    assert.deepEqual(JSON.parse(String(init?.body)), { title: draft.title, body: `${draft.body}\n\n${marker}` });
    return Response.json(issue, { status: 201 });
  };

  assert.deepEqual(await createGitHubReviewIssue(config, draft, fetcher), summary);
  assert.deepEqual(methods, ["GET", "POST"]);
});

test("recovers a committed issue after an interrupted response without another POST", async () => {
  let writtenBody: string | undefined;
  const methods: string[] = [];
  const fetcher: typeof fetch = async (_input, init) => {
    methods.push(init?.method ?? "");
    if (init?.method === "POST") {
      writtenBody = JSON.parse(String(init.body)).body;
      throw new Error("Connection closed");
    }
    return Response.json(writtenBody ? [{ ...issue, body: writtenBody }] : []);
  };

  assert.deepEqual(await createGitHubReviewIssue(config, draft, fetcher), summary);
  assert.deepEqual(methods, ["GET", "POST", "GET"]);
});

test("reports an uncertain write and leaves later checks read-only", async () => {
  const methods: string[] = [];
  const fetcher: typeof fetch = async (_input, init) => {
    methods.push(init?.method ?? "");
    if (init?.method === "POST") return new Response("API error", { status: 503 });
    return Response.json([]);
  };

  await assert.rejects(createGitHubReviewIssue(config, draft, fetcher), GitHubIssueWriteUncertainError);
  assert.equal(await findGitHubReviewIssue(config, draft.reviewId, fetcher), undefined);
  assert.deepEqual(methods, ["GET", "POST", "GET", "GET"]);
});
