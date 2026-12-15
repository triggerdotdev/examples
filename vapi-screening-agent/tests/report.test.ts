import { afterEach, expect, it, vi } from "vitest";
import type { Claim } from "../src/lib/call-report";
import { candidateEmail, managerEmail, type Report } from "../src/lib/report";
import { buildReport } from "../src/trigger/screen-candidate";

afterEach(() => vi.unstubAllGlobals());

const claim = (subject: string, quote: string): Claim => ({ kind: "library", project: "scraper", subject, quote });
const evidenceUrl = "https://github.com/octo-example/scraper/blob/main/requirements.txt";
const report: Report = {
  username: "octo-example",
  profileUrl: "https://github.com/octo-example",
  repoCount: 12,
  skipReason: null,
  claims: [
    {
      claim: claim("LangGraph", "It uses <script>LangGraph</script>."),
      verdict: "Verified",
      evidenceUrl,
      note: "Found it.",
      toolCalls: [],
    },
    {
      claim: claim("a Rust log parser", "I built a Rust log parser."),
      verdict: "Can't verify from public GitHub",
      evidenceUrl: null,
      note: "No Rust repo.",
      toolCalls: [],
    },
  ],
};
const decisionUrl = "http://localhost:3000/decide/waitpoint_abc";

it("the report shows the profile, the disclaimer, each verdict and file, and the decision link", () => {
  const { html } = managerEmail(report, decisionUrl);
  const expected = [
    'href="https://github.com/octo-example"',
    "does not check who owns",
    "Can&#39;t verify",
    `href="${evidenceUrl}"`,
    ">scraper/requirements.txt</a>",
    decisionUrl,
  ];
  for (const text of expected) expect(html).toContain(text);
  expect(html).not.toContain("<script>");
});

it("the report says why nothing was checked", () => {
  expect(managerEmail({ ...report, claims: [], skipReason: "No claims." }, decisionUrl).html).toContain("Nothing was checked.</strong> No claims.");
});

it("approve sends the booking link and nothing from the report", () => {
  const { html } = candidateEmail({ decision: "approve", reason: "" }, report, "https://cal.com/brightwater/second-round");
  expect(html).toContain("https://cal.com/brightwater/second-round");
  expect(html).not.toContain("/decide/");
});

it("reject sends the notes on unconfirmed claims and the typed reason, never the report", () => {
  const { html } = candidateEmail({ decision: "reject", reason: " We need more backend work. " }, report, "https://cal.com/x");
  expect(html).toContain("a Rust log parser: No Rust repo.");
  expect(html).toContain("Note from the hiring manager: We need more backend work.");
  for (const text of ["/decide/", "Claim report", "requirements.txt"]) expect(html).not.toContain(text);
  expect(candidateEmail({ decision: "reject", reason: "" }, report, "https://cal.com/x").html).not.toContain("Note from the hiring manager");
});

it("buildReport says why nothing was checked", async () => {
  const skipReason = async (username: string, claims = [claim("Python", "Python.")]) =>
    (await buildReport(username, claims, "t")).skipReason;
  // Stub fetch first, so a "bad name!" lookup that skips the username check fails here instead of calling GitHub.
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
  expect(await skipReason("")).toBe("The candidate did not enter a GitHub username.");
  expect(await skipReason("bad name!")).toBe('GitHub has no user named "bad name!".');
  expect(await skipReason("octo-example")).toBe("octo-example has no public repos.");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  expect(await skipReason("no-such-user")).toBe('GitHub has no user named "no-such-user".');
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([{ name: "a", private: false }])));
  expect(await skipReason("octo-example", [])).toBe("The call gave no project claims to check.");
});
