import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  project: process.env.TRIGGER_PROJECT_REF || "set-your-project-ref",
  dirs: ["./trigger"],
  runtime: "node-24",
  maxDuration: 1200,
});
