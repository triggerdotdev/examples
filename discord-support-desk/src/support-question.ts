import { createHmac } from "node:crypto";
import { isSnowflake } from "./support-onboarding.ts";

export const supportQuestionMaxLength = 500;
export const supportSignatureHeader = "x-webhook-signature";

export type SupportReplyMode = "fixture" | "model";

export interface SupportQuestion {
  id: string;
  guildId: string;
  /** The configured support channel, which is the parent when threadId is present. */
  channelId: string;
  threadId?: string;
  question: string;
  mode?: SupportReplyMode;
}

export interface SupportWebhookConfig {
  url: string;
  secret: string;
}

export function parseSupportQuestion(value: unknown): SupportQuestion | undefined {
  if (typeof value !== "object" || value === null) return;

  const { id, guildId, channelId, threadId, question: rawQuestion, mode } = value as Record<string, unknown>;
  if (
    !isSnowflake(id) || !isSnowflake(guildId) || !isSnowflake(channelId) ||
    (threadId !== undefined && (!isSnowflake(threadId) || threadId === channelId)) ||
    typeof rawQuestion !== "string" ||
    (mode !== undefined && mode !== "fixture" && mode !== "model")
  ) return;

  const question = rawQuestion.trim();
  if (!question || question.length > supportQuestionMaxLength) return;

  return { id, guildId, channelId, question, ...(mode && { mode }), ...(threadId && { threadId }) };
}

export function isRecentSupportQuestion(id: string, now = Date.now()): boolean {
  const issuedAt = discordInteractionTime(id);
  return issuedAt !== undefined && issuedAt <= now + 5_000 && now - issuedAt <= 120_000;
}

export function discordInteractionTime(id: string): number | undefined {
  if (isSnowflake(id)) return Number(BigInt(id) >> 22n) + 1420070400000;
}

export function readSupportWebhookConfig(env: NodeJS.ProcessEnv): SupportWebhookConfig {
  const url = URL.parse(env.SUPPORT_WEBHOOK_URL ?? "");
  const secret = env.SUPPORT_WEBHOOK_SECRET;
  if (!url || url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Set SUPPORT_WEBHOOK_URL to the HTTPS Trigger.dev webhook URL.");
  }
  if (!secret) throw new Error("Set SUPPORT_WEBHOOK_SECRET to the endpoint's signing secret.");

  return { url: url.href, secret };
}

export async function sendSupportQuestion(
  event: SupportQuestion,
  config: SupportWebhookConfig,
): Promise<void> {
  const { id, guildId, channelId, question, mode, threadId } = event;
  await sendSignedSupportEvent({ id, guildId, channelId, question, mode, threadId }, config);
}

export async function sendSignedSupportEvent(
  event: object,
  config: SupportWebhookConfig,
): Promise<void> {
  const body = JSON.stringify(event);
  const signature = createHmac("sha256", config.secret).update(body).digest("hex");
  const response = await fetch(config.url, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json", [supportSignatureHeader]: signature },
    body,
    signal: AbortSignal.timeout(8_000),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`Trigger.dev rejected the support event (HTTP ${response.status}).`);
}
