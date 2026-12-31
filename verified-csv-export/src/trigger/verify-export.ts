import { task, wait } from "@trigger.dev/sdk";
import { verifyCsv, type Receipt } from "../check.ts";

export const verifyExport = task({
  id: "verify-saved-csv",
  retry: { maxAttempts: 1 },
  run: async (receipt: Receipt) => {
    // A replay checks the same run. This task cannot start a replacement export.
    return verifyCsv(receipt, process.env.JOBS_API_KEY, () => wait.for({ seconds: 30 }));
  },
});
