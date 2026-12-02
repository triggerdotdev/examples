import { chromium } from "playwright-core";
import { z } from "zod";

const fixtureUrl = "https://trigger-checkpoint.example/state";

export const checkpointSchema = z.object({
  operation: z.enum(["write", "verify"]),
  checkpoint: z.string().regex(/^[a-z0-9-]{1,64}$/),
});

export async function browserCheckpoint(
  endpoint: string,
  { operation, checkpoint }: z.infer<typeof checkpointSchema>,
) {
  const key = `trigger-cloudbrowser-example:${checkpoint}`;
  let browser;
  try {
    browser = await chromium.connectOverCDP(endpoint, { timeout: 10_000 });
  } catch {
    throw new Error("Could not connect to Chrome. Check that it is running and its CDP grant is valid.");
  }

  try {
    const page = await browser.contexts()[0].newPage();
    try {
      await page.route(fixtureUrl, (route) => route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Trigger.dev browser checkpoint fixture</title>",
      }));
      await page.goto(fixtureUrl, { waitUntil: "domcontentloaded", timeout: 10_000 });
      const present = await page.evaluate(({ key, operation }) => {
        if (operation === "write") localStorage.setItem(key, "saved");
        return localStorage.getItem(key) === "saved";
      }, { key, operation });
      return { checkpoint, operation, present };
    } finally {
      await page.close();
    }
  } catch {
    throw new Error("Could not check the synthetic browser checkpoint.");
  } finally {
    await browser.close().catch(() => {});
  }
}
