import { task, wait } from "@trigger.dev/sdk";
import { generate, type MediaRequest } from "../lib/media.ts";

export const generateMedia = task({
  id: "pixelrouter-media",
  retry: { maxAttempts: 1 },
  run: async (input: MediaRequest, { ctx }) => {
    const key = process.env.PIXELROUTER_API_KEY ?? "";
    if (!key.startsWith("pr_test_") && process.env.PIXELROUTER_ALLOW_LIVE !== "true")
      throw new Error("Use a sandbox key or explicitly allow live generation");
    return generate(input, {
      key,
      limit: Number(process.env.PIXELROUTER_MAX_USD ?? "2"),
      token: ctx.run.id,
      pause: async () => { await wait.for({ seconds: 10 }); },
    });
  },
});
