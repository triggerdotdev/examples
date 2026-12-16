import { AbortTaskRunError, logger, metadata, queue, schedules, schemaTask } from "@trigger.dev/sdk";
import { z } from "zod";
import { digestDayMs, publishSupportDigest, summarizeSupportDigest } from "../support-digest.ts";
import { readSupportTarget } from "../support-onboarding.ts";

const digestRange = z.object({
  start: z.iso.date(),
  end: z.iso.date(),
  publish: z.boolean().default(false),
}).refine(({ start, end }) => start < end, "The digest end date must follow its start date.");
const digestQueue = queue({ name: "discord-digest", concurrencyLimit: 1 });

async function runDigest({ start, end, publish }: z.output<typeof digestRange>, environment: string) {
  const target = readSupportTarget(process.env);
  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  if (environment !== "DEVELOPMENT" || !target || (publish && !token)) {
    throw new AbortTaskRunError("Use the local DEV worker with a Discord support channel and a bot token for posting.");
  }
  const summary = summarizeSupportDigest(target, new Date(start), new Date(end));
  const delivery = publish && token
    ? await logger.trace("Post Discord support digest", () => publishSupportDigest(target, token, summary, start, end))
    : { status: "preview" as const };
  if (delivery.status === "already-posted") {
    const result = { start, end, ...delivery };
    metadata.set("digest", result);
    return result;
  }
  const result = { start, end, ...summary, status: delivery.status, messageId: "messageId" in delivery ? delivery.messageId : null };
  metadata.set("digest", {
    start, end, status: result.status, messageId: result.messageId, questionCount: summary.questionCount,
    reportCount: summary.reportCount, unresolvedCount: summary.unresolvedCount, filedCount: summary.filedCount,
  });
  return result;
}

export const supportDigest = schemaTask({
  id: "support-digest",
  queue: digestQueue,
  schema: digestRange,
  run: (payload, { ctx }) => runDigest(payload, ctx.environment.type),
});

export const weeklySupportDigest = schedules.task({
  id: "weekly-support-digest",
  queue: digestQueue,
  cron: { pattern: "0 9 * * 1", timezone: "Africa/Nairobi", environments: ["DEVELOPMENT"] },
  run: ({ timestamp, scheduleId }, { ctx }) => {
    const end = new Date(timestamp).toISOString().slice(0, 10);
    const start = new Date(Date.parse(end) - 7 * digestDayMs).toISOString().slice(0, 10);
    return runDigest({ start, end, publish: scheduleId !== "sched_1234" }, ctx.environment.type);
  },
});
