import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  project: "proj_your_project_ref",
  runtime: "node-24",
  maxDuration: 300,
  dirs: ["./src/trigger"],
});
