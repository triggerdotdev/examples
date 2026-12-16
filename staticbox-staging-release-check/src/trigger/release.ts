import { AbortTaskRunError, task } from "@trigger.dev/sdk";
import { checkRelease, ReleaseCheckFailed, type ReleaseCheckInput } from "../release-check.ts";

export const stagingReleaseCheck = task({
  id: "staticbox-staging-release-check",
  queue: { concurrencyLimit: 1 },
  maxDuration: 75,
  retry: { maxAttempts: 2, minTimeoutInMs: 2_000 },
  run: async (input: ReleaseCheckInput) => {
    try {
      return await checkRelease(input, {
        apiKey: process.env.STATICBOX_API_KEY?.trim() ?? "",
        hostname: process.env.STATICBOX_STAGING_HOST?.trim().toLowerCase() || "staticbox.co",
      });
    } catch (error) {
      if (error instanceof ReleaseCheckFailed) throw new AbortTaskRunError(error.message);
      throw error;
    }
  },
});
