import type { APIEmbed } from "discord.js";
import { isSnowflake } from "./support-onboarding.ts";

export class DiscordMessageError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Discord could not post the support reply (HTTP ${status}).`);
    this.status = status;
  }
}

export async function postDiscordSupportReply(
  channelId: string,
  interactionId: string,
  text: string,
): Promise<string> {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) throw new Error("Set DISCORD_BOT_TOKEN for the Trigger.dev worker.");

  return postDiscordSupportMessage(channelId, interactionId, token, { content: text });
}

export async function postDiscordSupportMessage(
  channelId: string,
  nonce: string,
  token: string,
  body: { content: string } | { embeds: APIEmbed[] },
): Promise<string> {
  const response = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
    method: "POST",
    redirect: "error",
    headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      ...body,
      allowed_mentions: { parse: [] },
      nonce,
      enforce_nonce: true,
    }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new DiscordMessageError(response.status);
  }

  const message = await response.json() as { id?: unknown };
  if (!isSnowflake(message.id)) throw new Error("Discord did not return a valid message ID.");
  return message.id;
}
