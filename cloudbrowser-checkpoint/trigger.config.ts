import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  project: "proj_replace_with_your_project_reference",
  runtime: "node",
  maxDuration: 60,
  dirs: ["./src/trigger"],
  retries: {
    enabledInDev: true,
    default: { maxAttempts: 2, minTimeoutInMs: 1000, maxTimeoutInMs: 2000 },
  },
  build: { external: ["playwright-core"] },
});
