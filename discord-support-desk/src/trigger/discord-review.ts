import { AbortTaskRunError, idempotencyKeys, logger, metadata, webhook, webhooks } from "@trigger.dev/sdk";
import { finishDiscordReview, postDiscordReview } from "../discord-review-messages.ts";
import { postDiscordSupportReply } from "../discord-support-reply.ts";
import {
  createGitHubReviewIssue,
  findGitHubReviewIssue,
  readGitHubReviewConfig,
  type GitHubReviewConfig,
} from "../github-review-issues.ts";
import { gatewayModel } from "../relay-finch-model.ts";
import { draftRelayFinchReview } from "../relay-finch-review-draft.ts";
import { ReviewStore, type ReviewRecord } from "../review-store.ts";
import { readSupportTarget } from "../support-onboarding.ts";
import { isRecentSupportQuestion } from "../support-question.ts";
import { parseSupportReviewEvent, readSupportReviewerRole, readSupportReviewMode } from "../support-review.ts";
import { discordSupport } from "./discord-support.ts";

function reportReviewStatus(status: string, reviewId: string, fields: Record<string, string | number> = {}) {
  const result = { status, reviewId, ...fields };
  metadata.set("review", result);
  logger.info(`Discord review ${status}`, result);
}

async function fileApprovedReview(store: ReviewStore, review: ReviewRecord, github: GitHubReviewConfig) {
  if (review.issue) return review.issue;

  const issue = store.reserveIssueWrite(review.id)
    ? await createGitHubReviewIssue(github, { reviewId: review.id, ...review.draft })
    : await findGitHubReviewIssue(github, review.id);
  if (issue) return store.markFiled(review.id, issue)?.issue;
}

export async function handleDiscordReview(event: unknown, environment: string) {
  const request = parseSupportReviewEvent(event);
  const target = readSupportTarget(process.env);
  const roleId = readSupportReviewerRole(process.env);
  const mode = readSupportReviewMode(process.env);
  if (
    request?.eventType !== "review.request" || !target || !roleId || !mode ||
    request.guildId !== target.guildId || request.channelId !== target.channelId
  ) return;
  const { id: reviewId, report, channelId, guildId } = request;
  if (environment !== "DEVELOPMENT") {
    throw new AbortTaskRunError("Reviews require a persistent SQLite file on the local development worker.");
  }

  const github = mode === "github" ? readGitHubReviewConfig() : undefined;
  const useModel = process.env.RELAY_FINCH_REPLY_MODE === "model";
  if (mode === "github" && (!github || !useModel)) {
    throw new AbortTaskRunError("GitHub review requires model mode and a dedicated GitHub repository and token.");
  }
  const destination = JSON.stringify([mode, guildId, channelId, roleId, github?.owner, github?.repo]);
  const store = new ReviewStore();
  try {
    let review = store.get(reviewId);
    if (review && review.destination !== destination) {
      throw new AbortTaskRunError("The review belongs to a different mode, role or repository.");
    }
    if (!review) {
      if (!isRecentSupportQuestion(reviewId)) return;
      const proposal = useModel
        ? await draftRelayFinchReview(report, gatewayModel(), github)
        : { draft: { title: "Relay Finch report preview", body: report } };
      if ("clarification" in proposal) {
        await postDiscordSupportReply(channelId, reviewId, `More detail needed for this report. ${proposal.clarification}`);
        return reportReviewStatus("clarification-requested", reviewId);
      }
      review = store.create(reviewId, proposal.draft, destination);
    }

    if (review.status === "pending") {
      const waiterKey = await idempotencyKeys.create(`review-${reviewId}`, { scope: "global" });
      const waiter = await webhooks.waiter.create(discordSupport, {
        match: {
          "event.eventType": "review.decision",
          "event.reviewId": reviewId,
          "event.guildId": guildId,
          "event.channelId": channelId,
          "event.reviewerRoleId": roleId,
        },
        filter: "event.decision in ['approve', 'reject']",
        timeout: "10m",
        idempotencyKey: waiterKey,
        idempotencyKeyTTL: "7d",
      });
      if (!review.messageId) {
        const messageId = await postDiscordReview(channelId, reviewId, review.draft);
        review = store.recordMessage(reviewId, messageId)!;
      }
      reportReviewStatus("awaiting-moderator", reviewId, { waiterId: waiter.id });
      const result = await webhooks.waiter.wait(waiter);
      if (!result.ok) {
        if (result.error.name !== "WaitpointTimeoutError") throw result.error;
        review = store.decide(reviewId, "expired")!;
      } else {
        const decision = parseSupportReviewEvent(result.output.event);
        if (
          decision?.eventType !== "review.decision" || decision.reviewId !== reviewId ||
          decision.guildId !== guildId || decision.channelId !== channelId || decision.reviewerRoleId !== roleId
        ) throw new AbortTaskRunError("The resumed event did not match the review.");
        review = store.decide(reviewId, decision.decision === "approve" ? "approved" : "rejected", decision.reviewerId)!;
        reportReviewStatus("decision-received", reviewId, { deliveryId: result.output.deliveryId, decision: decision.decision });
      }
    }

    if (!review.messageId) throw new Error("The review message ID has not been recorded.");
    const messageId = review.messageId;
    if (review.status === "rejected" || review.status === "expired") {
      await finishDiscordReview(channelId, messageId, { status: review.status }, review.draft);
      return reportReviewStatus(review.status, reviewId);
    }

    if (!github) {
      await finishDiscordReview(channelId, messageId, { status: "preview-approved" }, review.draft);
      return reportReviewStatus("preview-approved", reviewId);
    }

    let issue: ReviewRecord["issue"];
    try {
      issue = await logger.trace("Resolve approved GitHub issue", () => fileApprovedReview(store, review, github));
    } catch {
      logger.warn("GitHub issue could not be confirmed", { reviewId });
    }
    if (!issue) {
      await finishDiscordReview(channelId, messageId, { status: "write-uncertain" }, review.draft);
      return reportReviewStatus("write-uncertain", reviewId);
    }
    await finishDiscordReview(channelId, messageId, { status: "filed", issueUrl: issue.url }, review.draft);
    return reportReviewStatus("filed", reviewId, { issueNumber: issue.number, issueUrl: issue.url });
  } finally {
    store.close();
  }
}

export const discordReview = webhook({
  id: "discord-review",
  endpoint: discordSupport,
  filter: "event.eventType == 'review.request'",
  queue: { concurrencyLimit: 1 },
  retry: { maxAttempts: 2 },
  maxDuration: 90,
  onEvent: ({ event, ctx }) => handleDiscordReview(event, ctx.environment.type),
});
