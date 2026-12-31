import { Jobs } from "@primitivesystemsdev/sdk";

// Supply this from the app's trusted export record, never directly from a browser.
export type Receipt = {
  runId: string;
  versionId: string;
  workspaceId: string;
  projectId: string;
  bytes: number;
  sha256: string;
};

const pending = new Set(["queued", "starting", "running", "retry_wait", "cancel_requested"]);

function unavailable(): never {
  // Keep upstream response bodies out of task errors.
  throw new Error("Could not read or verify the saved export. Check the original run.");
}

export async function verifyCsv(
  receipt: Receipt,
  apiKey: string | undefined,
  pause: () => Promise<unknown>,
) {
  if (!apiKey) throw new Error("Configure a development JOBS_API_KEY with read scope only.");
  if (
    !receipt || !/^run_[a-f0-9]{32}$/.test(receipt.runId) ||
    !/^ver_[a-f0-9]{32}$/.test(receipt.versionId) ||
    !/^ws_[a-f0-9]{32}$/.test(receipt.workspaceId) ||
    !/^prj_[a-f0-9]{32}$/.test(receipt.projectId) ||
    !/^[a-f0-9]{64}$/.test(receipt.sha256) ||
    !Number.isSafeInteger(receipt.bytes) || receipt.bytes <= 0 || receipt.bytes > 4 * 1024 * 1024
  ) {
    throw new Error("Expected a saved CSV receipt, size (up to 4 MiB) and SHA-256.");
  }

  const jobs = new Jobs({ baseUrl: "https://primitivesystems.dev", apiKey, retries: 0, timeoutMs: 10_000 });
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await pause();
    const me = await jobs.me().catch(unavailable);
    if (
      me.workspaceId !== receipt.workspaceId || me.projectId !== receipt.projectId ||
      me.environment !== "development" || !Array.isArray(me.scopes) ||
      me.scopes.length !== 1 || me.scopes[0] !== "read"
    ) {
      throw new Error("Use a read-only key for the original development project.");
    }

    const run = await jobs.runs.get(receipt.runId).catch(unavailable);
    if (run.id !== receipt.runId || run.versionId !== receipt.versionId || run.job !== "csv-export") {
      throw new Error("The saved run does not match the reviewed CSV job.");
    }
    if (pending.has(run.status)) continue;
    if (run.status !== "succeeded" || !run.finishedAt) throw new Error("The export did not succeed.");

    // Two attempts can both write export.csv. The successful output chooses one.
    const output = run.output;
    if (
      !output || typeof output !== "object" || !("artifactId" in output) ||
      typeof output.artifactId !== "string" || !output.artifactId
    ) {
      throw new Error("Missing or expired export output.");
    }
    const files = run.artifacts.filter((file) => file.id === output.artifactId);
    const [file] = files;
    if (
      files.length !== 1 || !file || file.name !== "export.csv" || file.contentType !== "text/csv" ||
      file.size !== receipt.bytes || file.digest !== receipt.sha256
    ) {
      throw new Error("The selected file does not match the expected CSV.");
    }
    if (
      !(Date.parse(file.expiresAt) > Date.now()) ||
      (run.contentExpiresAt != null && !(Date.parse(run.contentExpiresAt) > Date.now()))
    ) throw new Error("The saved output or file has expired.");
    await jobs.artifacts.downloadVerified(file).catch(unavailable);
    return { status: "verified", bytes: file.size };
  }
  throw new Error("Export still pending. Check the same receipt again later.");
}
