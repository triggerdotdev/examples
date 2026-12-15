import { Routes, SlashCommandBuilder } from "discord.js";
import { isSnowflake, type SupportTarget } from "./support-onboarding.ts";
import { supportQuestionMaxLength } from "./support-question.ts";

export const askCommand = new SlashCommandBuilder()
  .setName("ask")
  .setDescription("Ask about the Relay Finch SDK")
  .addStringOption((option) =>
    option
      .setName("question")
      .setDescription("Your question about Relay Finch")
      .setRequired(true)
      .setMaxLength(supportQuestionMaxLength),
  );

export async function registerDiscordAsk(target: SupportTarget, token: string): Promise<string> {
  const route = Routes.applicationGuildCommands(target.applicationId, target.guildId);
  const response = await fetch(`https://discord.com/api/v10${route}`, {
    method: "POST",
    redirect: "error",
    headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
    body: JSON.stringify(askCommand.toJSON()),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Discord could not register /ask (HTTP ${response.status}).`);
  }
  const command = await response.json() as { id?: unknown };
  if (!isSnowflake(command.id)) throw new Error("Discord did not return a valid /ask command ID.");
  return command.id;
}
