import { z } from "zod";

const NOT_PUBLIC = "No public repo with that name belongs to this user.";

export const RepoSchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
  language: z.string().nullable(),
  stars: z.number(),
  fork: z.boolean(),
  defaultBranch: z.string(),
});
export type Repo = z.infer<typeof RepoSchema>;

// Keys are `${repo.name}/${path}`; values are file contents.
export type Fetched = Map<string, string>;

export function isValidUsername(username: string): boolean {
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(username);
}

// Returns null when GitHub has nothing there: 404, or 409 for an empty repo. Throws on any other error.
async function gh(path: string, accept = "application/vnd.github+json"): Promise<Response | null> {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      Accept: accept,
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (res.status === 404 || res.status === 409) return null;
  if (!res.ok) throw new Error(`GitHub ${path} failed with ${res.status}: ${await res.text()}`);
  return res;
}

type ApiRepo = {
  name: string;
  description: string | null;
  language: string | null;
  stargazers_count: number;
  fork: boolean;
  private: boolean;
  default_branch: string;
};

export async function listPublicRepos(username: string): Promise<Repo[] | null> {
  const repos: Repo[] = [];
  for (let page = 1; ; page++) {
    const res = await gh(`/users/${encodeURIComponent(username)}/repos?type=owner&per_page=100&page=${page}`);
    if (!res) return null;
    const batch = (await res.json()) as ApiRepo[];
    for (const r of batch.filter((repo) => !repo.private)) {
      repos.push({
        name: r.name,
        description: r.description,
        language: r.language,
        stars: r.stargazers_count,
        fork: r.fork,
        defaultBranch: r.default_branch,
      });
    }
    if (batch.length < 100) return repos;
  }
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export function fileUrl(username: string, repo: Repo, path: string): string {
  return `https://github.com/${username}/${repo.name}/blob/${repo.defaultBranch}/${encodePath(path)}`;
}

export function findRepo(repos: Repo[], name: string): Repo | undefined {
  return repos.find((r) => r.name.toLowerCase() === name.toLowerCase());
}

// The only way the agent reaches GitHub. It refuses any repo outside the public list.
export function makeRepoAccess(username: string, repos: Repo[], fetched: Fetched) {
  const repoPath = (repo: Repo) => `/repos/${username}/${encodeURIComponent(repo.name)}`;
  const branch = (repo: Repo) => encodeURIComponent(repo.defaultBranch);
  return {
    async listFiles(repoName: string) {
      const repo = findRepo(repos, repoName);
      if (!repo) return { error: NOT_PUBLIC };
      const res = await gh(`${repoPath(repo)}/git/trees/${branch(repo)}?recursive=1`);
      if (!res) return { paths: [], truncated: false };
      const body = (await res.json()) as { tree: Array<{ path: string; type: string }>; truncated: boolean };
      const paths = body.tree.filter((e) => e.type === "blob").map((e) => e.path);
      return { paths: paths.slice(0, 3000), truncated: body.truncated || paths.length > 3000 };
    },
    async readFile(repoName: string, path: string) {
      const repo = findRepo(repos, repoName);
      if (!repo) return { error: NOT_PUBLIC };
      // fetch resolves "." and ".." in the URL, so such a path would leave this repo.
      if (path.split("/").some((s) => s === "." || s === ".." || s === "")) return { error: "File not found." };
      const res = await gh(`${repoPath(repo)}/contents/${encodePath(path)}?ref=${branch(repo)}`, "application/vnd.github.raw");
      if (!res) return { error: "File not found." };
      const content = (await res.text()).slice(0, 20_000);
      fetched.set(`${repo.name}/${path}`, content);
      return { content };
    },
  };
}
