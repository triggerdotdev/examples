import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  // Your project ref, from the Trigger.dev dashboard (Project settings).
  project: "proj_your_project_ref",
  dirs: ["./src/trigger"],
  // Waiting on a token doesn't count toward maxDuration, so the web agent's run time isn't billed here.
  maxDuration: 300,
});
