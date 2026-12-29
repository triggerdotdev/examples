import { buildDigestCard, sendFeishuCard, type DigestStory, type FeishuCard } from "./feishu.ts";

type Fetch = typeof fetch;

const FRONT_PAGE_URL = "https://hn.algolia.com/api/v1/search";

type AlgoliaHit = {
  objectID?: unknown;
  title?: unknown;
  url?: unknown;
  points?: unknown;
  num_comments?: unknown;
};

type AlgoliaResponse = {
  hits?: unknown;
};

export function parseDigestLimit(value: string | undefined, fallback = 5): number {
  const trimmed = value?.trim();
  if (!trimmed) return fallback;
  const limit = Number(trimmed);
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
    throw new Error("FEISHU_DIGEST_LIMIT must be an integer from 1 to 20.");
  }
  return limit;
}

export async function fetchTopStories(limit: number, fetchImpl: Fetch = fetch): Promise<DigestStory[]> {
  const url = `${FRONT_PAGE_URL}?tags=front_page&hitsPerPage=${limit}`;
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`Hacker News returned HTTP ${response.status}.`);
  }
  const data = (await response.json()) as AlgoliaResponse;
  if (!Array.isArray(data.hits)) {
    throw new Error("Hacker News returned an unexpected response.");
  }

  return data.hits.slice(0, limit).map((raw) => {
    const hit = raw as AlgoliaHit;
    const id = String(hit.objectID ?? "");
    const title = typeof hit.title === "string" && hit.title.trim() ? hit.title.trim() : "Untitled story";
    return {
      id,
      title,
      url: typeof hit.url === "string" && hit.url ? hit.url : `https://news.ycombinator.com/item?id=${id}`,
      points: typeof hit.points === "number" ? hit.points : 0,
      comments: typeof hit.num_comments === "number" ? hit.num_comments : 0,
    };
  });
}

export function formatDigestDate(timestamp: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(timestamp));
}

export function summarizeDigest(stories: DigestStory[], date: string): string {
  if (stories.length === 0) {
    return `No front page stories were returned for ${date}.`;
  }
  const lines = stories.map(
    (story, index) =>
      `${index + 1}. [${story.title}](${story.url}) — ${story.points} points · ${story.comments} comments`,
  );
  return `Top ${stories.length} Hacker News stories for ${date}:\n\n${lines.join("\n")}`;
}

export type DigestEnv = {
  FEISHU_WEBHOOK_URL?: string;
  FEISHU_WEBHOOK_SECRET?: string;
  FEISHU_DIGEST_LIMIT?: string;
};

export async function runFeishuDigest({
  limit,
  dryRun = false,
  env,
  fetchImpl = fetch,
  now = Date.now,
}: {
  limit?: number;
  dryRun?: boolean;
  env: DigestEnv;
  fetchImpl?: Fetch;
  now?: () => number;
}): Promise<{
  status: "preview" | "sent";
  date: string;
  stories: DigestStory[];
  card: FeishuCard;
  timestamp: string | null;
}> {
  const count = limit ?? parseDigestLimit(env.FEISHU_DIGEST_LIMIT);
  const stories = await fetchTopStories(count, fetchImpl);
  const date = formatDigestDate(now());
  const card = buildDigestCard(date, summarizeDigest(stories, date));

  if (dryRun) {
    return { status: "preview", date, stories, card, timestamp: null };
  }

  const webhookUrl = env.FEISHU_WEBHOOK_URL?.trim();
  const secret = env.FEISHU_WEBHOOK_SECRET?.trim();
  if (!webhookUrl || !secret) {
    throw new Error("Set FEISHU_WEBHOOK_URL and FEISHU_WEBHOOK_SECRET in the worker environment.");
  }

  const delivery = await sendFeishuCard({ webhookUrl, secret, card, fetchImpl, now });
  return { status: "sent", date, stories, card, timestamp: delivery.timestamp };
}
