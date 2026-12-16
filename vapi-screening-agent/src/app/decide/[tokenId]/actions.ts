"use server";

import { wait } from "@trigger.dev/sdk";
import { redirect } from "next/navigation";

export async function decide(tokenId: string, decision: "approve" | "reject", formData: FormData) {
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 1000);
  const token = await wait.retrieveToken(tokenId);
  if (token.status === "WAITING") {
    try {
      await wait.completeToken(tokenId, { decision, reason });
    } catch (err) {
      // A second click can race the first. The page below shows the real state either way.
      console.error("completeToken failed", err);
    }
  }
  redirect(`/decide/${tokenId}`);
}
