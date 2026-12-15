import { createHash } from "node:crypto";

export interface GitHubReviewConfig {
  owner: string;
  repo: string;
  token: string;
}

export interface GitHubIssueSummary {
  number: number;
  title: string;
  url: string;
}

export interface GitHubReviewDraft {
  reviewId: string;
  title: string;
  body: string;
}

export class GitHubIssueWriteUncertainError extends Error {
  constructor() {
    super("GitHub issue creation could not be confirmed. Reconcile the review marker before any future write.");
    this.name = "GitHubIssueWriteUncertainError";
  }
}

const markerPrefix = "<!-- relay-finch-review:";
const issuePageSize = 100;
const maxReconciliationPages = 10;
const commonWords = new Set([
  "about", "after", "and", "are", "can", "does", "for", "from", "get", "how", "into",
  "our", "that", "the", "their", "this", "was", "what", "when", "with", "would", "you", "your",
]);

function isRepositoryTarget(owner: string, repo: string): boolean {
  return /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(owner) &&
    /^[a-z\d._-]{1,100}$/i.test(repo) && repo !== "." && repo !== "..";
}

export function readGitHubReviewConfig(env = process.env): GitHubReviewConfig | undefined {
  const owner = env.GITHUB_OWNER?.trim() ?? "";
  const repo = env.GITHUB_REPO?.trim() ?? "";
  const token = env.GITHUB_TOKEN?.trim() ?? "";

  if (!isRepositoryTarget(owner, repo) || !token || /\s/.test(token)) return;
  return { owner, repo, token };
}

function issuesUrl(config: GitHubReviewConfig): URL {
  if (!isRepositoryTarget(config.owner, config.repo)) {
    throw new Error("Configure a valid GitHub issue repository.");
  }
  return new URL(`https://api.github.com/repos/${config.owner}/${config.repo}/issues`);
}

function summarizeIssue(value: unknown, config: GitHubReviewConfig): GitHubIssueSummary | undefined {
  if (!value || typeof value !== "object" || "pull_request" in value) return;

  const { number, title } = value as Record<string, unknown>;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1 ||
      typeof title !== "string" || title.trim() === "") return;

  return { number, title, url: `https://github.com/${config.owner}/${config.repo}/issues/${number}` };
}

function githubRequest(
  fetcher: typeof fetch,
  config: GitHubReviewConfig,
  url: URL,
  body?: { title: string; body: string },
): Promise<Response> {
  return fetcher(url, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${config.token}`,
      "content-type": "application/json",
      "x-github-api-version": "2026-03-10",
    },
    body: body && JSON.stringify(body),
  });
}

async function listIssuePage(
  config: GitHubReviewConfig,
  fetcher: typeof fetch,
  sort: "created" | "updated",
  page: number,
  state: "all" | "open" = "all",
) {
  const url = issuesUrl(config);
  url.search = new URLSearchParams({
    state,
    sort,
    direction: "desc",
    per_page: String(issuePageSize),
    page: String(page),
  }).toString();

  const response = await githubRequest(fetcher, config, url);
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`GitHub could not list issues (HTTP ${response.status}).`);
  }

  const data: unknown = await response.json();
  if (!Array.isArray(data)) throw new Error("GitHub did not return a list of issues.");

  const issues = data.flatMap((value: unknown) => {
    const summary = summarizeIssue(value, config);
    if (!summary) return [];
    const { body } = value as Record<string, unknown>;
    return [{ ...summary, body: typeof body === "string" ? body : "" }];
  });

  return { issues, hasNextPage: /;\s*rel="next"/.test(response.headers.get("link") ?? "") };
}

export async function listOpenGitHubIssues(
  config: GitHubReviewConfig,
  fetcher: typeof fetch = fetch,
): Promise<GitHubIssueSummary[]> {
  const { issues } = await listIssuePage(config, fetcher, "updated", 1, "open");
  return issues.slice(0, 3).map(({ number, title, url }) => ({ number, title, url }));
}

/** Find up to five matching issues among the repository's 100 most recently updated issues and PRs. */
export async function findRelatedGitHubIssues(
  config: GitHubReviewConfig,
  query: string,
  fetcher: typeof fetch = fetch,
): Promise<GitHubIssueSummary[]> {
  const words = query.toLowerCase().slice(0, 500).match(/[a-z\d]{3,}/g) ?? [];
  const terms = [...new Set(words.filter((word) => !commonWords.has(word)))];
  if (terms.length === 0) return [];

  const { issues } = await listIssuePage(config, fetcher, "updated", 1);
  return issues
    .map(({ number, title, url, body }) => {
      const titleWords = new Set(title.toLowerCase().match(/[a-z\d]{3,}/g) ?? []);
      const bodyWords = new Set(body.toLowerCase().match(/[a-z\d]{3,}/g) ?? []);
      const score = terms.reduce((total, term) =>
        total + (titleWords.has(term) ? 3 : 0) + (bodyWords.has(term) ? 1 : 0), 0);
      return { number, title, url, score };
    })
    .filter((issue) => issue.score > 0)
    .sort((first, second) => second.score - first.score)
    .slice(0, 5)
    .map(({ number, title, url }) => ({ number, title, url }));
}

function reviewMarker(reviewId: string): string {
  if (!reviewId.trim() || reviewId.length > 256) throw new Error("Enter a valid review ID.");
  const hash = createHash("sha256").update(reviewId).digest("hex");
  return `${markerPrefix}${hash} -->`;
}

/** Read the repository directly so reconciliation does not depend on GitHub's search index. */
export async function findGitHubReviewIssue(
  config: GitHubReviewConfig,
  reviewId: string,
  fetcher: typeof fetch = fetch,
): Promise<GitHubIssueSummary | undefined> {
  const marker = reviewMarker(reviewId);

  for (let page = 1; page <= maxReconciliationPages; page++) {
    const { issues, hasNextPage } = await listIssuePage(config, fetcher, "created", page);
    const match = issues.find((issue) => issue.body.split(/\r?\n/).includes(marker));
    if (match) return { number: match.number, title: match.title, url: match.url };
    if (!hasNextPage) return;
  }

  throw new Error("Could not check all GitHub issues for the review marker.");
}

/** Call only after acquiring the persisted write guard for this review. */
export async function createGitHubReviewIssue(
  config: GitHubReviewConfig,
  draft: GitHubReviewDraft,
  fetcher: typeof fetch = fetch,
): Promise<GitHubIssueSummary> {
  const title = draft.title.trim();
  const description = draft.body.trim();
  if (!title || /[\r\n]/.test(title) || !description || description.includes(markerPrefix)) {
    throw new Error("Enter a single-line issue title and a description.");
  }

  const existing = await findGitHubReviewIssue(config, draft.reviewId, fetcher);
  if (existing) return existing;

  const body = `${description}\n\n${reviewMarker(draft.reviewId)}`;
  let response: Response | undefined;
  try {
    response = await githubRequest(fetcher, config, issuesUrl(config), { title, body });
    if (response.status === 201) {
      const issue = summarizeIssue(await response.json(), config);
      if (issue) return issue;
    } else {
      await response.body?.cancel();
    }
  } catch {
    // GitHub may have created the issue even when the response never arrived.
  }

  if (response && [400, 401, 403, 404, 410, 422, 429].includes(response.status)) {
    throw new Error(`GitHub declined the issue (HTTP ${response.status}).`);
  }

  const recovered = await findGitHubReviewIssue(config, draft.reviewId, fetcher).catch(() => undefined);
  if (recovered) return recovered;
  throw new GitHubIssueWriteUncertainError();
}
