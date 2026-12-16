import { additionalFiles } from "@trigger.dev/build/extensions/core";
import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  project: process.env.TRIGGER_PROJECT_REF ?? "",
  dirs: ["./src/trigger"],
  maxDuration: 30,
  // Keep DEV data paths relative to the project, across worker builds.
  legacyDevProcessCwdBehaviour: true,
  retries: { enabledInDev: false },
  build: { extensions: [additionalFiles({ files: ["docs/product/*.md"] })] },
});
