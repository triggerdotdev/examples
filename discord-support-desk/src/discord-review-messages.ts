import { ButtonStyle, ComponentType, escapeMarkdown, MessageFlags, type APIEmbed, type RESTPostAPIChannelMessageJSONBody } from "discord.js";
import type { ReviewDraft } from "./review-store.ts";
import { isSnowflake } from "./support-onboarding.ts";

type ReviewOutcome =
  | { status: "approved" | "rejected" | "expired" | "preview-approved" | "write-uncertain" }
  | { status: "filed" | "duplicate"; issueUrl: string };

type ReviewMessage = Pick<RESTPostAPIChannelMessageJSONBody, "components" | "nonce" | "enforce_nonce" | "embeds" | "flags"> & { content: string };

const reviewButtonPrefix = "rf-review:";
const reviewColors = {
  pending: 0xf0b232,
  approved: 0x57f287,
  "preview-approved": 0x5865f2,
  filed: 0x57f287,
  duplicate: 0x5865f2,
  rejected: 0xed4245,
  expired: 0x949ba4,
  "write-uncertain": 0xf0b232,
};

export function parseDiscordReviewButton(customId: string) {
  if (!customId.startsWith(reviewButtonPrefix)) return;

  const [decision, reviewId, extra] = customId.slice(reviewButtonPrefix.length).split(":");
  if (extra !== undefined || !isSnowflake(reviewId) || (decision !== "approve" && decision !== "reject")) return;
  return { reviewId, decision } as const;
}

function reviewDraftText(draft: ReviewDraft) {
  return `\n\n**${escapeMarkdown(draft.title)}**\n>>> ${draft.body}`;
}

function reviewOutcomeCopy(outcome: ReviewOutcome): [label: string, detail: string] {
  if (outcome.status === "filed") return ["Bug report filed", `GitHub issue <${outcome.issueUrl}>`];
  if (outcome.status === "duplicate") return ["Existing GitHub issue", `This report matches <${outcome.issueUrl}>.`];
  if (outcome.status === "approved") return ["Bug report approved", "Relay Finch Support is filing the issue."];
  if (outcome.status === "preview-approved") return ["Preview approved", "Approval recorded in preview mode."];
  if (outcome.status === "rejected") return ["Bug report rejected", "The reviewer closed this draft."];
  if (outcome.status === "expired") return ["Review expired", "The approval window closed. Use `/report` to try again."];
  return ["Issue creation needs verification", "Check the GitHub repository before filing the report again."];
}

function reviewEmbed(status: keyof typeof reviewColors, label: string, detail: string, draft?: ReviewDraft, issueUrl?: string): APIEmbed {
  const sections = draft?.body.trim().split(/\n\n(?=\*\*)/) ?? [];
  const fields = sections.map((section) => {
    const match = /^\*\*(Observed|Expected|Reproduction|Sources|Potentially related)\*\*\n([\s\S]+)$/.exec(section);
    if (match && match[2].trim() && match[2].length <= 1024) return { name: match[1], value: match[2] };
  });
  const structured = fields.length > 0 && fields.every((field) => field !== undefined) && fields.length <= 25;
  const issueNumber = issueUrl?.match(/\/issues\/(\d+)$/)?.[1];
  return {
    color: reviewColors[status],
    author: { name: issueNumber ? `${label} · GitHub #${issueNumber}` : label },
    title: draft?.title.trim().slice(0, 256) || (issueNumber ? `Issue #${issueNumber}` : undefined),
    url: issueUrl,
    description: [detail, structured ? undefined : draft?.body].filter(Boolean).join("\n\n") || undefined,
    fields: structured ? fields : undefined,
  };
}

async function sendReviewMessage(path: string, method: "POST" | "PATCH", body: ReviewMessage, fallbackContent: string) {
  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  if (!token) throw new Error("Set DISCORD_BOT_TOKEN for the Trigger.dev worker.");
  if (fallbackContent.length > 2_000) throw new Error("The full review draft exceeds the Discord message limit.");

  const send = (message: ReviewMessage) => fetch(`https://discord.com/api/v10${path}`, {
    method,
    redirect: "error",
    headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ ...message, allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(8_000),
  });
  let response = await send(body);
  if (response.status === 403) {
    const error = await response.json().catch(() => undefined) as { code?: number } | undefined;
    if (error?.code === 50013) {
      response = await send({ ...body, content: fallbackContent, embeds: [], flags: MessageFlags.SuppressEmbeds });
    }
  }
  if (!response.ok) {
    if (!response.bodyUsed) await response.body?.cancel();
    throw new Error(`Discord could not save the review message (HTTP ${response.status}).`);
  }
  return response;
}

export async function postDiscordReview(channelId: string, reviewId: string, draft: ReviewDraft): Promise<string> {
  if (!isSnowflake(channelId) || !isSnowflake(reviewId)) throw new Error("A Discord channel and review ID are required.");

  const label = "Bug report ready for review";
  const detail = "Review the proposed GitHub issue, then choose Approve or Reject.";
  const payload: ReviewMessage = {
    content: "",
    embeds: [reviewEmbed("pending", label, detail, draft)],
    flags: 0,
    nonce: reviewId,
    enforce_nonce: true,
    components: [{
      type: ComponentType.ActionRow,
      components: [
        { type: ComponentType.Button, style: ButtonStyle.Success, label: "Approve", custom_id: `${reviewButtonPrefix}approve:${reviewId}` },
        { type: ComponentType.Button, style: ButtonStyle.Secondary, label: "Reject", custom_id: `${reviewButtonPrefix}reject:${reviewId}` },
      ],
    }],
  };
  const fallback = `## ${label}\n${detail}${reviewDraftText(draft)}`;
  const response = await sendReviewMessage(`/channels/${channelId}/messages`, "POST", payload, fallback);
  const message = await response.json() as { id?: unknown };
  if (!isSnowflake(message.id)) throw new Error("Discord did not return a valid review message ID.");
  return message.id;
}

export async function finishDiscordReview(
  channelId: string,
  messageId: string,
  outcome: ReviewOutcome,
  draft?: ReviewDraft,
): Promise<void> {
  if (!isSnowflake(channelId) || !isSnowflake(messageId)) throw new Error("A Discord channel and message ID are required.");

  const [label, detail] = reviewOutcomeCopy(outcome);
  const issueUrl = "issueUrl" in outcome ? outcome.issueUrl : undefined;
  const payload: ReviewMessage = {
    content: "",
    embeds: [reviewEmbed(outcome.status, label, issueUrl ? "" : detail, draft, issueUrl)],
    flags: 0,
    components: issueUrl ? [{
      type: ComponentType.ActionRow,
      components: [{ type: ComponentType.Button, style: ButtonStyle.Link, label: "View issue on GitHub", url: issueUrl }],
    }] : [],
  };
  const fallback = `## ${label}\n${detail}` + (draft ? reviewDraftText(draft) : "");
  const response = await sendReviewMessage(`/channels/${channelId}/messages/${messageId}`, "PATCH", payload, fallback);
  await response.body?.cancel();
}
