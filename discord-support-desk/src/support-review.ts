import { z } from "zod";
import { isSnowflake } from "./support-onboarding.ts";
import { sendSignedSupportEvent, type SupportWebhookConfig } from "./support-question.ts";

export const supportReportMaxLength = 800;
const snowflake = z.string().refine(isSnowflake);
const interaction = { id: snowflake, guildId: snowflake, channelId: snowflake };

const reviewEvent = z.discriminatedUnion("eventType", [
  z.object({
    ...interaction,
    eventType: z.literal("review.request"),
    reporterId: snowflake,
    report: z.string().trim().min(1).max(supportReportMaxLength),
  }),
  z.object({
    ...interaction,
    eventType: z.literal("review.decision"),
    reviewId: snowflake,
    reviewerId: snowflake,
    reviewerRoleId: snowflake,
    decision: z.enum(["approve", "reject"]),
  }),
]);

export type SupportReviewEvent = z.infer<typeof reviewEvent>;
export type SupportReviewRequest = Extract<SupportReviewEvent, { eventType: "review.request" }>;

export function parseSupportReviewEvent(event: unknown): SupportReviewEvent | undefined {
  const parsed = reviewEvent.safeParse(event);
  if (parsed.success) return parsed.data;
}

export function readSupportReviewerRole(env: NodeJS.ProcessEnv): string | undefined {
  const role = env.DISCORD_REVIEWER_ROLE_ID?.trim();
  if (isSnowflake(role) && role !== env.DISCORD_GUILD_ID?.trim()) return role;
}

export function readSupportReviewMode(env: NodeJS.ProcessEnv) {
  const mode = env.RELAY_FINCH_REVIEW_MODE;
  if (mode === "preview" || mode === "github") return mode;
}

export function sendSupportReviewEvent(event: SupportReviewEvent, config: SupportWebhookConfig) {
  return sendSignedSupportEvent(event, config);
}
