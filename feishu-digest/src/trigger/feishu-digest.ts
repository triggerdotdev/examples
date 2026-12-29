import { metadata, schedules, schemaTask } from "@trigger.dev/sdk";
import { z } from "zod";
import { runFeishuDigest } from "../lib/digest.ts";

const digestPayload = z.object({
  limit: z.number().int().min(1).max(20).optional(),
  dryRun: z.boolean().default(false),
});

async function runDigest(limit?: number, dryRun = false) {
  const result = await runFeishuDigest({ limit, dryRun, env: process.env });
  metadata.set("digest", {
    status: result.status,
    date: result.date,
    storyCount: result.stories.length,
    topStory: result.stories[0]?.title ?? null,
    ...(dryRun ? {} : { delivery: "feishu-webhook" }),
  });
  return {
    status: result.status,
    date: result.date,
    stories: result.stories,
    card: result.card,
  };
}

export const sendFeishuDigest = schemaTask({
  id: "send-feishu-digest",
  schema: digestPayload,
  run: ({ limit, dryRun }) => runDigest(limit, dryRun),
});

export const dailyFeishuDigest = schedules.task({
  id: "daily-feishu-digest",
  cron: { pattern: "0 9 * * *", timezone: "Asia/Shanghai" },
  run: () => runDigest(undefined, false),
});
