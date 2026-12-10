export interface ReleaseCheckInput {
  url: string;
  marker: string;
}

interface ReleaseCheckConfig {
  apiKey: string;
  hostname: string;
  fetcher?: typeof fetch;
}

export class ReleaseCheckFailed extends Error {}

function allowedUrl(value: string, hostname: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ReleaseCheckFailed("Enter an HTTPS URL on the configured staging hostname.");
  }
  if (
    url.protocol !== "https:" || url.hostname !== hostname ||
    url.username || url.password || url.port
  ) {
    throw new ReleaseCheckFailed("The page URL is outside the configured staging hostname.");
  }
  return url;
}

export async function checkRelease(
  input: ReleaseCheckInput,
  { apiKey, hostname, fetcher = fetch }: ReleaseCheckConfig,
): Promise<{ httpStatus: number }> {
  if (!apiKey) throw new ReleaseCheckFailed("Set STATICBOX_API_KEY for this project.");
  if (typeof input?.url !== "string" || typeof input.marker !== "string" || !input.marker.trim()) {
    throw new ReleaseCheckFailed("Provide a staging URL and visible release marker.");
  }
  const url = allowedUrl(input.url, hostname);
  const response = await fetcher("https://staticbox.co/api/browser/read", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ url: url.href, format: "text", max_chars: 50_000 }),
  });
  if (!response.ok) {
    const message = "StaticBox returned HTTP " + response.status + ".";
    if (response.status === 429 || response.status >= 500) throw new Error(message);
    throw new ReleaseCheckFailed(message);
  }

  let page: { url?: unknown; status?: unknown; content?: unknown } | null;
  try {
    page = await response.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new ReleaseCheckFailed("StaticBox did not return a usable page response.");
  }
  if (typeof page?.url !== "string") {
    throw new ReleaseCheckFailed("StaticBox did not return the final page URL.");
  }
  allowedUrl(page.url, hostname);
  if (
    typeof page.status !== "number" || !Number.isInteger(page.status) ||
    page.status < 200 || page.status >= 300
  ) {
    throw new ReleaseCheckFailed("The staging page returned an unsuccessful HTTP status.");
  }
  if (typeof page.content !== "string" || !page.content.includes(input.marker)) {
    throw new ReleaseCheckFailed("The release marker was not visible on the staging page.");
  }
  return { httpStatus: page.status };
}
