import assert from "node:assert/strict";
import { test } from "node:test";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { draftRelayFinchReview, formatReviewProposal } from "../src/relay-finch-review-draft.ts";

const analysis: Parameters<typeof formatReviewProposal>[0] = {
  title: "Duplicate 429 retry",
  observed: "Two delivery attempts have the same attempt number after the first response was 429.",
  expected: "Relay Finch retries once with the next attempt number.",
  reproduction: "Return 429 with Retry-After: 15 on the first request, then 204 on any retry.",
  sourceIds: ["retries"],
  relatedIssueNumber: 17,
  clarification: null,
};
const related = [{
  number: 17,
  title: "Retry produces duplicate attempt",
  url: "https://github.com/relay-finch/support-fixture/issues/17",
}];

test("includes a source and links only a related issue returned by the search", () => {
  const known = formatReviewProposal(analysis, related);
  assert.ok("draft" in known);
  assert.ok(known.draft.body.includes("docs/product/retries.md"));
  assert.ok(known.draft.body.includes(`[#17](${related[0].url})`));

  const unknown = formatReviewProposal({ ...analysis, relatedIssueNumber: 99 }, related);
  assert.ok("draft" in unknown);
  assert.doesNotMatch(unknown.draft.body, /Potentially related|#99|github\.com/);

  const noLookup = formatReviewProposal(analysis, []);
  assert.ok("draft" in noLookup);
  assert.doesNotMatch(noLookup.draft.body, /Potentially related|#17|github\.com/);
});

test("accepts optional model placeholders and only links issue numbers found in the lookup", () => {
  const noMatch = formatReviewProposal({ ...analysis, relatedIssueNumber: "None", clarification: "None" }, related);
  assert.ok("draft" in noMatch);
  assert.doesNotMatch(noMatch.draft.body, /Potentially related|github\.com/);
  const match = formatReviewProposal({ ...analysis, relatedIssueNumber: "17" }, related);
  assert.ok("draft" in match);
  assert.match(match.draft.body, /\[#17\]/);
});

test("requests clarification when reproduction details or sources are missing", () => {
  for (const proposal of [
    formatReviewProposal({ ...analysis, reproduction: "" }, related),
    formatReviewProposal({ ...analysis, observed: "" }, related),
    formatReviewProposal({ ...analysis, expected: "" }, related),
    formatReviewProposal({ ...analysis, sourceIds: [] }, related),
  ]) {
    assert.deepEqual(proposal, {
      clarification: "What did you expect, and what exact steps and response codes reproduced the behavior?",
    });
  }

  assert.deepEqual(
    formatReviewProposal({ ...analysis, clarification: "Which retry attempt appears twice?" }, related),
    { clarification: "Which retry attempt appears twice?" },
  );
});

test("keeps the timing and response codes in a detailed model observation", async () => {
  const observed = [
    "The third delivery arrived one second after the second attempt, while the retry guide specifies a 30-second delay.",
    "The receiver recorded requests at 14:00:00, 14:00:10 and 14:00:11 UTC for one delivery ID.",
    "The receiver returned HTTP 503 for the first two requests and HTTP 204 for the third, which reproduced the timing difference.",
  ].join(" ");
  assert.ok(observed.length > 300);
  const usage = {
    inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 10, text: 10, reasoning: undefined },
  };
  const calls = [
    { name: "readRelayFinchDocs", input: {} },
    { name: "proposeReview", input: { ...analysis, observed, relatedIssueNumber: "None" } },
  ];
  const model = new MockLanguageModelV4({
    doStream: calls.map(({ name, input }) => ({
      stream: simulateReadableStream({ chunks: [
        { type: "stream-start", warnings: [] },
        { type: "tool-call", toolCallId: name, toolName: name, input: JSON.stringify(input) },
        { type: "finish", finishReason: { unified: "tool-calls", raw: "tool-calls" }, usage },
      ] }),
    })),
  });
  const result = await draftRelayFinchReview("The third test attempt came early.", model);
  assert.ok("draft" in result);
  assert.ok(result.draft.body.includes(observed));
});
