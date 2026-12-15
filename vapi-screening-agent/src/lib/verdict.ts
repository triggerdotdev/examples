import { z } from "zod";
import type { Claim } from "./call-report";
import { fileUrl, findRepo, type Fetched, type Repo } from "./github";

const VERDICTS = ["Verified", "Partly verified", "Can't verify from public GitHub"] as const;
export type Verdict = (typeof VERDICTS)[number];
export const CANT: Verdict = "Can't verify from public GitHub";

export const ModelVerdict = z.object({
  verdict: z.enum(VERDICTS),
  repo: z.string().nullable(),
  path: z.string().nullable(),
  summary: z.string(),
});
export type ModelVerdict = z.infer<typeof ModelVerdict>;
export type CheckedClaim = { claim: Claim; verdict: Verdict; evidenceUrl: string | null; note: string; toolCalls: string[] };

const DEPENDENCY_FILE =
  /(^|\/)(package\.json|requirements[\w.-]*\.txt|pyproject\.toml|Pipfile|setup\.py|setup\.cfg|environment\.ya?ml|Cargo\.toml|go\.mod|Gemfile|pom\.xml|build\.gradle(\.kts)?|composer\.json)$/i;
const PROSE_FILE = /(^|\/)readme[^/]*$|\.(md|mdx|rst|ipynb|txt)$/i;

// A call transcript can split a name ("lang graph", "fire crawl"), so only letters and digits count.
const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const mentions = (text: string, name: string) => {
  const wanted = normalize(name);
  return wanted !== "" && text.split("\n").some((line) => normalize(line).includes(wanted));
};
const importsIt = (content: string, name: string) =>
  content.split("\n").some((line) => /^\s*(import\s|from\s)|require\(/.test(line) && mentions(line, name));

// The main language that the most own (non-fork) repos share, in lower case.
function topLanguage(repos: Repo[]): string | null {
  const counts = new Map<string, number>();
  for (const r of repos) {
    if (r.fork || !r.language) continue;
    const l = r.language.toLowerCase();
    counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function strongEvidence(claim: Claim, repo: Repo, repos: Repo[], path: string, content: string): string | null {
  if (claim.kind === "library") {
    if (DEPENDENCY_FILE.test(path) && mentions(content, claim.subject)) return null;
    if (!PROSE_FILE.test(path) && importsIt(content, claim.subject)) return null;
    return `The agent read ${repo.name}/${path}, but it did not find ${claim.subject} in a dependency file or an import line.`;
  }
  if (claim.kind === "language") {
    const lang = claim.subject.toLowerCase();
    if (repo.language?.toLowerCase() !== lang) {
      return `The agent found ${repo.name}, but its main language on GitHub is ${repo.language ?? "not set"}, not ${claim.subject}.`;
    }
    if (PROSE_FILE.test(path)) return `The agent cited ${repo.name}/${path}, which is not a source file.`;
    if (claim.project) return null;
    const top = topLanguage(repos);
    if (top === lang) return null;
    return `The agent found ${claim.subject} code in ${repo.name}, but ${top ?? "no language"} is the main language of more of the candidate's own repos.`;
  }
  if (!repo.fork) return null;
  return `The agent found ${repo.name}, but it is a fork of another project, not one the candidate started.`;
}

export function checkEvidence(
  claim: Claim,
  model: ModelVerdict,
  ctx: { username: string; repos: Repo[]; fetched: Fetched },
): Omit<CheckedClaim, "toolCalls"> {
  if (model.verdict === CANT) return { claim, verdict: CANT, evidenceUrl: null, note: model.summary };
  const repo = model.repo ? findRepo(ctx.repos, model.repo) : undefined;
  const content = repo && model.path ? ctx.fetched.get(`${repo.name}/${model.path}`) : undefined;
  if (!repo || !model.path || content === undefined) {
    return { claim, verdict: CANT, evidenceUrl: null, note: "The agent named no public file that it read, so nothing shows this claim." };
  }
  const evidenceUrl = fileUrl(ctx.username, repo, model.path);
  if (model.verdict === "Partly verified") return { claim, verdict: "Partly verified", evidenceUrl, note: model.summary };
  const problem = strongEvidence(claim, repo, ctx.repos, model.path, content);
  if (problem) return { claim, verdict: "Partly verified", evidenceUrl, note: problem };
  return { claim, verdict: "Verified", evidenceUrl, note: model.summary };
}

export function failedClaim(claim: Claim): CheckedClaim {
  return { claim, verdict: CANT, evidenceUrl: null, note: "GitHub check failed.", toolCalls: [] };
}
