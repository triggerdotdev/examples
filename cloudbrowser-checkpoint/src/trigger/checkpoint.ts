import { AbortTaskRunError, schemaTask } from "@trigger.dev/sdk";
import { browserCheckpoint, checkpointSchema } from "../browser-checkpoint";

export const cloudbrowserCheckpoint = schemaTask({
  id: "cloudbrowser-checkpoint",
  schema: checkpointSchema,
  run: async (payload) => {
    const endpoint = process.env.CLOUDBROWSER_CDP_URL;
    if (!endpoint?.startsWith("wss://")) {
      throw new AbortTaskRunError("Set CLOUDBROWSER_CDP_URL to the browser's WSS grant.");
    }
    return browserCheckpoint(endpoint, payload);
  },
});
