import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseCallReport } from "../src/lib/call-report";

const claim = { kind: "language", project: "", subject: "Python", quote: "I mostly write Python." };

// Parses the fixture report with `result` as its claims output, after `edit` changes its message.
function parse(result: unknown, edit: (message: any) => void = () => {}) {
  const event = JSON.parse(readFileSync("tests/fixtures/end-of-call-report.json", "utf8"));
  Object.values<{ result: unknown }>(event.message.artifact.structuredOutputs)[0].result = result;
  edit(event.message);
  return parseCallReport(event);
}

it("reads the call ID, the variables and the claims, and drops a claim with an empty subject", () => {
  expect(parse([{ ...claim, subject: " " }, claim])).toEqual({
    callId: "00000000-0000-4000-8000-000000000000",
    githubUsername: "octo-example",
    candidateEmail: "candidate@example.com",
    claims: [claim],
  });
});

it("returns no claims when the structured output is missing or malformed", () => {
  expect(parse([claim], (m) => (m.artifact.structuredOutputs = {}))?.claims).toEqual([]);
  expect(parse("not a list")?.claims).toEqual([]);
});

it("returns null for other event types and events with no call ID", () => {
  expect(parse([], (m) => (m.type = "status-update"))).toBeNull();
  expect(parse([], (m) => delete m.call)).toBeNull();
});
