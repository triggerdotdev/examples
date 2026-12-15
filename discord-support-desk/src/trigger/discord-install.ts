import { resolve } from "node:path";
import { AbortTaskRunError, logger, metadata, webhook, webhooks } from "@trigger.dev/sdk";
import { completeDiscordOnboarding } from "../discord-onboarding-guide.ts";
import { planSupportOnboarding, readSupportTarget } from "../support-onboarding.ts";

export const discordInstall = webhooks.endpoint.define({
  id: "discord-install",
  source: webhooks.discord(),
  description: "Discord Webhook Events for the support app.",
});

export const supportOnboarding = webhook({
  id: "support-onboarding",
  endpoint: discordInstall,
  filter: "event.event.type == 'APPLICATION_AUTHORIZED' && event.event.data.integration_type == 0",
  queue: { concurrencyLimit: 1 },
  onEvent: async ({ event, ctx }) => {
    const target = readSupportTarget(process.env);
    const receipt = planSupportOnboarding(event, target);
    metadata.set("onboarding", receipt);
    logger.info("Support onboarding receipt", receipt);
    if (receipt.status !== "ready" || !target) return;

    const token = process.env.DISCORD_BOT_TOKEN?.trim();
    if (ctx.environment.type !== "DEVELOPMENT" || !token) {
      throw new AbortTaskRunError("Onboarding requires the local DEV worker and DISCORD_BOT_TOKEN.");
    }
    const guide = await logger.trace("Register /ask and post the support guide", () =>
      completeDiscordOnboarding(target, receipt.authorizedAt, token, resolve(".relay-finch/onboarding.sqlite")));
    const result = { ...receipt, ...guide, openIssuesShown: guide.openIssuesShown ?? null };
    metadata.set("onboarding", result);
    logger.info("Discord support onboarding", result);
  },
});
