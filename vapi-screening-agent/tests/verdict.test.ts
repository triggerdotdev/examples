import { expect, it } from "vitest";
import type { Claim } from "../src/lib/call-report";
import type { Repo } from "../src/lib/github";
import { CANT, checkEvidence, failedClaim, type Verdict } from "../src/lib/verdict";

const repo = (name: string, language: string, fork = false): Repo => ({ name, description: null, language, stars: 0, fork, defaultBranch: "main" });
// TypeScript is the main language of most own repos. The fork does not count.
const repos = [repo("scraper", "Python"), repo("forked-lib", "Python", true), repo("app-a", "TypeScript"), repo("app-b", "TypeScript")];
const claim = (kind: Claim["kind"], subject: string, project = "scraper"): Claim => ({ kind, project, subject, quote: "" });
const lib = (subject: string) => claim("library", subject);
const SUMMARY = "The agent found one file and nothing else.";

// The model says `verdict` and cites `file` ("repo/path"). `content` is what the agent read there; null means it never read the file.
function check(c: Claim, verdict: Verdict, file: string | null, content: string | null = null) {
  const [repo, path] = file ? [file.slice(0, file.indexOf("/")), file.slice(file.indexOf("/") + 1)] : [null, null];
  const fetched = new Map(file && content !== null ? [[file, content]] : []);
  return checkEvidence(c, { verdict, repo, path, summary: SUMMARY }, { username: "octo-example", repos, fetched });
}

// In every case the model says Verified. Columns: name, claim, cited file, its content, the verdict code keeps, part of the note.
const CASES: [string, Claim, string, string | null, Verdict, string?][] = [
  ["library in a dependency file", lib("LangGraph"), "scraper/requirements.txt", "langgraph==0.4\n", "Verified"],
  ["library only in a README", lib("Django"), "scraper/README.md", "Built with Django.", "Partly verified", "dependency file or an import line"],
  ["library only in a notebook", lib("Django"), "scraper/nb/demo.ipynb", "import django\n", "Partly verified"],
  ["cited file never read", lib("Rust"), "scraper/Cargo.toml", null, CANT],
  ["cited repo not public", lib("LangGraph"), "private-repo/requirements.txt", "langgraph", CANT],
  ["language differs from the repo's", claim("language", "Rust"), "scraper/main.py", "print(1)", "Partly verified", "Python"],
  ["project in a fork", claim("project", "a web scraper"), "forked-lib/README.md", "x", "Partly verified"],
  ["project in an own repo", claim("project", "a web scraper"), "scraper/README.md", "x", "Verified"],
  ["library in an import line", lib("httpx"), "scraper/app/client.py", "import os\nimport httpx\n", "Verified"],
  ["language most own repos do not use", claim("language", "Python", ""), "scraper/main.py", "print(1)", "Partly verified", "typescript"],
  ["language most own repos use", claim("language", "TypeScript", ""), "app-a/index.ts", "export {}", "Verified"],
  ["language from a prose file", claim("language", "Python"), "scraper/README.md", "A Python scraper.", "Partly verified", "The agent cited scraper/README.md, which is not a source file."],
  ["name split into words", lib("lang graph"), "scraper/requirements.txt", "langgraph==0.4\nfirecrawl-py==1.0\n", "Verified"],
  ["another split name", lib("fire crawl"), "scraper/requirements.txt", "langgraph==0.4\nfirecrawl-py==1.0\n", "Verified"],
  ["split name in an import", lib("Lang-Graph"), "scraper/agent.py", "import os\nfrom langgraph.graph import StateGraph\n", "Verified"],
  ["library the file does not list", lib("Django"), "scraper/requirements.txt", "lang\ngraph\nrequests==2.32\n", "Partly verified"],
  ["name split over two lines", lib("lang graph"), "scraper/requirements.txt", "lang\ngraph\nrequests==2.32\n", "Partly verified"],
  ["name with no letters", lib("++"), "scraper/requirements.txt", "lang\ngraph\nrequests==2.32\n", "Partly verified"],
];

it.each(CASES)("%s", (_, c, file, content, verdict, note) => {
  const r = check(c, "Verified", file, content);
  expect(r.verdict).toBe(verdict);
  expect(r.evidenceUrl).toBe(verdict === CANT ? null : `https://github.com/octo-example/${file.replace("/", "/blob/main/")}`);
  if (note) expect(r.note).toContain(note);
});

it("checkEvidence passes Can't verify through with the model's summary", () => {
  expect(check(lib("Rust"), CANT, null)).toMatchObject({ verdict: CANT, evidenceUrl: null, note: SUMMARY });
});

it("failedClaim marks a claim whose check failed", () => {
  expect(failedClaim(lib("Rust"))).toMatchObject({ verdict: CANT, note: "GitHub check failed.", evidenceUrl: null });
});
