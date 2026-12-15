import { OpenTelemetry } from "@ai-sdk/otel";
import { gateway, registerTelemetry, tool, type LanguageModel } from "ai";
import { z } from "zod";
import { getRelayFinchDoc, relayFinchDocIds } from "./relay-finch-knowledge.ts";

registerTelemetry(new OpenTelemetry());

export const readRelayFinchDocs = tool({
  description: "Read the checked-in Relay Finch quickstart, signing and retry guides.",
  inputSchema: z.object({}),
  execute: async () => relayFinchDocIds.map(getRelayFinchDoc),
});

export function gatewayModel(): LanguageModel {
  if (!process.env.AI_GATEWAY_API_KEY?.trim()) {
    throw new Error("Configure an AI Gateway key before selecting model mode.");
  }
  return gateway(process.env.RELAY_FINCH_MODEL || "google/gemini-3.1-flash-lite");
}
