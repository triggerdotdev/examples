import { logger, metadata, webhook, webhooks } from "@trigger.dev/sdk";
import { postDiscordSupportReply } from "../discord-support-reply.ts";
import { answerSupportQuestion } from "../relay-finch-answer.ts";
import { recordSupportQuestion } from "../support-digest.ts";
import { readSupportTarget } from "../support-onboarding.ts";
import {
  isRecentSupportQuestion,
  parseSupportQuestion,
  supportSignatureHeader,
} from "../support-question.ts";
import type { SupportQuestion } from "../support-question.ts";
import type { SupportReviewEvent } from "../support-review.ts";

type DiscordSupportEvent = ((SupportQuestion & { eventType?: "support.question" }) | SupportReviewEvent) & {
  reviewId?: string;
  reviewerRoleId?: string;
};

export const discordSupport = webhooks.endpoint.define({
  id: "discord-support",
  description: "Signed support questions, bug reports and moderator decisions from the Discord Gateway bot.",
  source: webhooks.custom<DiscordSupportEvent>({
    scheme: "hmac",
    algorithm: "sha256",
    encoding: "hex",
    signatureHeader: supportSignatureHeader,
    signingString: "raw",
    idempotencyField: { from: "body", name: "id" },
  }),
});

export const supportQuestion = webhook({
  id: "support-question",
  endpoint: discordSupport,
  filter: "(event.eventType == null || event.eventType == 'support.question') && event.mode != 'model'",
  retry: { maxAttempts: 1 },
  onEvent: async ({ event, ctx }) => {
    const question = parseSupportQuestion(event);
    const target = readSupportTarget(process.env);
    if (!target) throw new Error("Configure the Discord application, guild and support channel IDs.");

    if (
      !question || question.mode === "model" ||
      question.guildId !== target.guildId || question.channelId !== target.channelId
    ) {
      metadata.set("support", { status: "ignored", reason: "invalid-question-or-target" });
      return;
    }
    // An old delivery replay should not post a new reply after the request has expired.
    if (!isRecentSupportQuestion(question.id)) {
      metadata.set("support", { status: "ignored", reason: "expired-interaction" });
      return;
    }

    if (ctx.environment.type === "DEVELOPMENT") recordSupportQuestion(question, question.id, question.question);
    const answer = answerSupportQuestion(question.question);
    const messageId = await postDiscordSupportReply(question.threadId ?? target.channelId, question.id, answer.text);
    const result = { status: "posted", messageId, threadId: question.threadId ?? null, source: answer.source ?? null };
    metadata.set("support", result);
    logger.info("Discord support reply posted", result);
  },
});
