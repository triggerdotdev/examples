import { RateLimitError, TinyFish } from "@tiny-fish/sdk";
import { AbortTaskRunError, logger, schedules, task, wait } from "@trigger.dev/sdk";

// The body TinyFish POSTs to webhook_url when a run finishes.
// See https://docs.tinyfish.ai/webhooks
type TinyFishWebhook = {
  event: "run.completed" | "run.failed" | "run.cancelled";
  run_id: string;
  status: "COMPLETED" | "FAILED" | "CANCELLED";
  data: {
    result: Record<string, unknown> | null;
    error: { message: string; category: string } | null;
    num_of_steps: number | null;
  };
};

export type WebAgentPayload = {
  url: string;
  goal: string;
  // JSON Schema for the result. Ask for a status field so you can tell "done" from "couldn't do it".
  outputSchema?: Record<string, unknown>;
};

// Tags this example's requests and runs in TinyFish; set your own name to override it.
process.env.TF_CLIENT_NAME ??= "trigger.dev";
process.env.TF_API_INTEGRATION ??= "trigger.dev";

// Reads TINYFISH_API_KEY. The SDK retries failed requests twice by default, which is
// right for reading a run but not for queueing one: POST /v1/automation/run-async has
// no idempotency key, so a retried request can queue a second, separate run.
const tinyfish = new TinyFish();
const tinyfishQueue = new TinyFish({ maxRetries: 0 });

// The SDK has no cancel method yet, so call the endpoint directly.
// Returns the run's status from the cancel response (CANCELLED, or COMPLETED/FAILED if the
// run had already finished), or null if no attempt out of three confirmed a status.
// Never throws, so callers can always end with their own error.
async function cancelRun(runId: string): Promise<string | null> {
  const attempts = 3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(`https://agent.tinyfish.ai/v1/runs/${runId}/cancel`, {
        method: "POST",
        headers: {
          "X-API-Key": process.env.TINYFISH_API_KEY ?? "",
          "X-TF-Client-Name": process.env.TF_CLIENT_NAME ?? "trigger.dev",
        },
      });
      if (res.ok) {
        const body = (await res.json()) as { status?: unknown };
        if (typeof body.status === "string") return body.status;
        logger.warn("TinyFish cancel response had no status", { runId, attempt });
      } else {
        logger.warn("TinyFish cancel failed", { runId, attempt, status: res.status });
      }
    } catch (error) {
      logger.warn("TinyFish cancel failed", { runId, attempt, error: String(error) });
    }
    if (attempt < attempts) {
      try {
        await wait.for({ seconds: 2 * attempt });
      } catch (error) {
        logger.warn("Backoff before the next cancel attempt failed", { runId, error: String(error) });
      }
    }
  }
  return null;
}

// Runs the TinyFish Web Agent on a site and returns its structured result.
// The task queues the run, hands TinyFish a waitpoint token URL as the webhook, and pauses.
// While the agent works in its own browser, this run is checkpointed and uses no compute.
export const tinyfishWebAgent = task({
  id: "tinyfish-web-agent",
  retry: { maxAttempts: 2 },
  run: async (payload: WebAgentPayload) => {
    const token = await wait.createToken({ timeout: "15m" });

    let queued;
    try {
      queued = await tinyfishQueue.agent.queue({
        url: payload.url,
        goal: payload.goal,
        output_schema: payload.outputSchema,
        webhook_url: token.url,
      });
    } catch (error) {
      // A rate limit means nothing was queued, so the task's own retry is safe.
      if (error instanceof RateLimitError) throw error;
      // Anything else (bad key, account problem, timeout, network error) either won't get
      // better on a retry or may already have queued a run. Don't retry.
      throw new AbortTaskRunError(`TinyFish did not confirm the run was queued: ${String(error)}`);
    }
    if (!queued.run_id) {
      throw new Error(`TinyFish did not queue the run: ${queued.error?.message ?? "unknown error"}`);
    }
    logger.info("TinyFish run queued", { runId: queued.run_id });

    let callback;
    try {
      callback = await wait.forToken<TinyFishWebhook>(token);
    } catch (error) {
      // The wait itself failed (not a timeout). The run may still be going, so cancel it and
      // don't retry: a retry would queue a second run.
      const status = await cancelRun(queued.run_id).catch(() => null);
      throw new AbortTaskRunError(
        `Waiting for TinyFish run ${queued.run_id} failed: ${String(error)} (cancel status: ${status ?? "unconfirmed"})`
      );
    }
    if (!callback.ok) {
      const status = await cancelRun(queued.run_id);
      if (status === null) {
        // Don't retry: the original run may still be going, and a retry would queue a second one.
        throw new AbortTaskRunError(
          `TinyFish run ${queued.run_id} timed out and could not be cancelled; cancel it in the TinyFish dashboard`
        );
      }
      // If the run finished but its webhook never arrived, read the result below instead of
      // treating it as cancelled. Only a run that was really cancelled lets the task retry.
      if (status !== "COMPLETED" && status !== "FAILED") {
        throw new Error(`TinyFish run ${queued.run_id} did not finish within 15 minutes and was cancelled`);
      }
    }

    // The callback URL is a bearer secret, so confirm the outcome with the API before using it.
    // If that read fails the run has still finished, so stop rather than queue another.
    let run;
    try {
      run = await tinyfish.runs.get(queued.run_id);
    } catch (error) {
      throw new AbortTaskRunError(`TinyFish run ${queued.run_id} finished but could not be read: ${String(error)}`);
    }
    if (run.status === "PENDING" || run.status === "RUNNING") {
      // The callback arrived before the run ended. Don't retry: that would queue a second run.
      const status = await cancelRun(queued.run_id);
      throw new AbortTaskRunError(
        `TinyFish run ${queued.run_id} was still ${run.status} after the callback (cancel status: ${status ?? "unconfirmed"})`
      );
    }
    if (run.status !== "COMPLETED") {
      throw new Error(`TinyFish run ${run.run_id} ${run.status}: ${run.error?.message ?? "no details"}`);
    }

    logger.info("TinyFish run completed", { runId: run.run_id, steps: run.num_of_steps });
    return { runId: run.run_id, result: run.result };
  },
});

// A daily job built on the task above. The site is a public scraping sandbox with a search
// form and paginated results, the kind of page where reading the HTML is not enough.
export const bruinsBestSeason = schedules.task({
  id: "bruins-best-season",
  cron: "0 14 * * *", // 14:00 UTC every day
  run: async () => {
    const child = await tinyfishWebAgent.triggerAndWait({
      url: "https://www.scrapethissite.com/pages/forms/",
      goal:
        'Search the hockey teams table for "Boston Bruins" and go through every page of results. ' +
        "Find the row with the most wins and return status \"found\" with the Year, Wins and Losses " +
        "columns copied from that same row. If the team is not in the table, return status " +
        '"not_found" with a reason.',
      outputSchema: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["found", "not_found"] },
          reason: { type: "string" },
          year: { type: "integer" },
          wins: { type: "integer" },
          losses: { type: "integer" },
        },
        required: ["status"],
      },
    });
    // The child task already retries on its own. If it failed, stop here: retrying this
    // schedule would queue another TinyFish run, possibly while the first is still going.
    if (!child.ok) {
      throw new AbortTaskRunError(`tinyfish-web-agent failed: ${String(child.error)}`);
    }
    const outcome = child.output;

    // A COMPLETED run means the agent finished, not that it met the goal: check the status you asked for.
    if (outcome.result?.status !== "found") {
      throw new Error(`Agent could not answer: ${String(outcome.result?.reason ?? "no reason given")}`);
    }
    logger.info("Best Bruins season", outcome.result);
    return outcome.result;
  },
});
