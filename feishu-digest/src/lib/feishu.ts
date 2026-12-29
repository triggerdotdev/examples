import { createHmac } from "node:crypto";

export type DigestStory = {
  id: string;
  title: string;
  url: string;
  points: number;
  comments: number;
};

export type FeishuCard = {
  config: { wide_screen_mode: boolean };
  header: {
    template: string;
    title: { tag: "plain_text"; content: string };
  };
  elements: Array<{
    tag: "div";
    text: { tag: "lark_md"; content: string };
  }>;
};

type Fetch = typeof fetch;

export function signFeishuWebhook(timestamp: string, secret: string): string {
  return createHmac("sha256", `${timestamp}\n${secret}`).update("").digest("base64");
}

export function buildDigestCard(date: string, markdown: string): FeishuCard {
  return {
    config: { wide_screen_mode: true },
    header: {
      template: "blue",
      title: { tag: "plain_text", content: `Hacker News digest · ${date}` },
    },
    elements: [
      {
        tag: "div",
        text: { tag: "lark_md", content: markdown },
      },
    ],
  };
}

export async function sendFeishuCard({
  webhookUrl,
  secret,
  card,
  fetchImpl = fetch,
  now = Date.now,
}: {
  webhookUrl: string;
  secret: string;
  card: FeishuCard;
  fetchImpl?: Fetch;
  now?: () => number;
}): Promise<{ timestamp: string; response: Record<string, unknown> }> {
  const timestamp = String(Math.floor(now() / 1000));
  const response = await fetchImpl(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      timestamp,
      sign: signFeishuWebhook(timestamp, secret),
      msg_type: "interactive",
      card,
    }),
  });

  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Feishu webhook returned HTTP ${response.status}: ${body}`);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(body) as Record<string, unknown>;
  } catch {
    throw new Error(`Feishu webhook returned invalid JSON: ${body}`);
  }

  const code = typeof parsed.code === "number" ? parsed.code : parsed.StatusCode;
  if (code !== undefined && code !== 0) {
    const message = typeof parsed.msg === "string" ? parsed.msg : parsed.StatusMessage;
    throw new Error(`Feishu webhook rejected the message (code ${String(code)}): ${String(message ?? body)}`);
  }

  return { timestamp, response: parsed };
}
