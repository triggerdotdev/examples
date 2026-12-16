import { afterEach, expect, it, vi } from "vitest";
import { listPublicRepos, makeRepoAccess } from "../src/lib/github";

afterEach(() => vi.unstubAllGlobals());

const stubFetch = (respond: (url: string) => Response) => {
  const fetchMock = vi.fn(async (url: string) => respond(url));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

it("listPublicRepos reads every page and drops private repos", async () => {
  const apiRepo = (i: number) => ({ name: `repo-${i}`, private: i === 7 });
  const fetchMock = stubFetch((url) => {
    const page = Number(new URL(url).searchParams.get("page"));
    return Response.json(Array.from({ length: page < 3 ? 100 : 50 }, (_, i) => apiRepo((page - 1) * 100 + i)));
  });
  const repos = await listPublicRepos("octo-example");
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(repos).toHaveLength(249);
  expect(repos?.find((r) => r.name === "repo-7")).toBeUndefined();
});

it("makeRepoAccess refuses repos outside the public list and paths that leave the repo, and records every file it reads", async () => {
  const fetchMock = stubFetch(() => new Response("requests==2.32.0\n"));
  const repos = [{ name: "price-tracker", description: null, language: "Python", stars: 3, fork: false, defaultBranch: "main" }];
  const fetched = new Map<string, string>();
  const access = makeRepoAccess("octo-example", repos, fetched);

  expect(await access.readFile("secret-repo", "package.json")).toEqual({ error: expect.stringContaining("public") });
  expect(await access.listFiles("secret-repo")).toEqual({ error: expect.stringContaining("public") });
  for (const path of ["../other/contents/package.json", "src/../../x", "./package.json", "src//x"]) {
    expect(await access.readFile("price-tracker", path)).toEqual({ error: "File not found." });
  }
  expect(fetchMock).not.toHaveBeenCalled();

  expect(await access.readFile("Price-Tracker", "requirements.txt")).toEqual({ content: "requests==2.32.0\n" });
  expect([...fetched]).toEqual([["price-tracker/requirements.txt", "requests==2.32.0\n"]]);
});
