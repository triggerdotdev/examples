import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  PermissionFlagsBits,
  Routes,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import { askCommand } from "../src/discord-ask-command.ts";
import { parseDiscordReviewButton } from "../src/discord-review-messages.ts";
import { readSupportTarget, type SupportTarget } from "../src/support-onboarding.ts";
import {
  parseSupportQuestion,
  readSupportWebhookConfig,
  sendSupportQuestion,
  type SupportReplyMode,
} from "../src/support-question.ts";
import {
  parseSupportReviewEvent,
  readSupportReviewerRole,
  readSupportReviewMode,
  sendSupportReviewEvent,
  supportReportMaxLength,
  type SupportReviewEvent,
} from "../src/support-review.ts";

type SupportWebhookConfig = ReturnType<typeof readSupportWebhookConfig>;

const reportCommand = new SlashCommandBuilder()
  .setName("report")
  .setDescription("Submit a Relay Finch bug for moderator review")
  .addStringOption((option) =>
    option
      .setName("report")
      .setDescription("What happened, what did you expect, and how can we reproduce it?")
      .setRequired(true)
      .setMaxLength(supportReportMaxLength),
  );

export async function handleAsk(
  interaction: ChatInputCommandInteraction,
  target: SupportTarget,
  webhook: SupportWebhookConfig,
  mode: SupportReplyMode,
) {
  const channel = interaction.channel;
  const thread = channel?.isThread() ? channel : undefined;
  const supportChannelId = thread ? thread.parentId : interaction.channelId;
  if (interaction.guildId !== target.guildId || supportChannelId !== target.channelId) {
    await interaction.reply({
      content: "Use /ask in the configured Relay Finch support channel or one of its threads.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (thread && !interaction.appPermissions?.has(PermissionFlagsBits.SendMessagesInThreads)) {
    await interaction.reply({
      content: "Relay Finch Support needs permission to send messages in this thread.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const question = parseSupportQuestion({
    id: interaction.id,
    guildId: interaction.guildId,
    channelId: supportChannelId,
    threadId: thread?.id,
    question: interaction.options.getString("question", true),
    mode,
  });
  if (!question) {
    await interaction.reply({
      content: "Enter a question about the Relay Finch SDK.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    await sendSupportQuestion(question, webhook);
  } catch {
    console.error("The Trigger.dev endpoint did not confirm receipt of the question.");
    await interaction.editReply(
      "Trigger.dev did not confirm receipt. Check this channel for a reply.",
    );
    return;
  }

  await interaction.editReply("Question received. The support reply will appear in this channel.");
}

async function forwardReviewEvent(
  interaction: ChatInputCommandInteraction | ButtonInteraction,
  event: SupportReviewEvent,
  webhook: SupportWebhookConfig,
) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    await sendSupportReviewEvent(event, webhook);
  } catch {
    console.error("The Trigger.dev endpoint did not confirm receipt of the review event.");
    await interaction.editReply("Trigger.dev did not confirm receipt. Check the channel for an update.");
    return;
  }

  await interaction.editReply(event.eventType === "review.request"
    ? "Report received. Relay Finch Support will post an update in this channel."
    : "Decision sent. The review message will show the outcome.");
}

async function handleReport(
  interaction: ChatInputCommandInteraction,
  target: SupportTarget,
  webhook: SupportWebhookConfig,
  reviewerRoleId: string | undefined,
) {
  if (!reviewerRoleId || interaction.guildId !== target.guildId || interaction.channelId !== target.channelId) {
    await interaction.reply({
      content: "Use /report in the configured Relay Finch support channel after enabling reviews.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const event = parseSupportReviewEvent({
    eventType: "review.request",
    id: interaction.id,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    reporterId: interaction.user.id,
    report: interaction.options.getString("report", true),
  });
  if (!event) {
    await interaction.reply({ content: "Enter a short bug report.", flags: MessageFlags.Ephemeral });
    return;
  }
  await forwardReviewEvent(interaction, event, webhook);
}

export async function handleReviewButton(
  interaction: ButtonInteraction,
  target: SupportTarget,
  webhook: SupportWebhookConfig,
  reviewerRoleId: string | undefined,
) {
  const button = parseDiscordReviewButton(interaction.customId);
  if (!button) return;

  if (interaction.guildId !== target.guildId || interaction.channelId !== target.channelId ||
    interaction.message.author.id !== interaction.client.user.id) {
    await interaction.reply({ content: "This review button is unavailable.", flags: MessageFlags.Ephemeral });
    return;
  }

  const roles = interaction.member?.roles;
  const hasReviewerRole = reviewerRoleId && (Array.isArray(roles)
    ? roles.includes(reviewerRoleId)
    : roles?.cache.has(reviewerRoleId));
  if (!reviewerRoleId || !hasReviewerRole) {
    await interaction.reply({
      content: "You need the configured reviewer role to decide this report.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const event = parseSupportReviewEvent({
    eventType: "review.decision",
    id: interaction.id,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    reviewerId: interaction.user.id,
    reviewerRoleId,
    ...button,
  });
  if (!event) {
    await interaction.reply({ content: "This review button is unavailable.", flags: MessageFlags.Ephemeral });
    return;
  }
  await forwardReviewEvent(interaction, event, webhook);
}

async function startBot() {
  const target = readSupportTarget(process.env);
  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  const mode = process.env.RELAY_FINCH_REPLY_MODE ?? "fixture";
  const reviewerRoleId = readSupportReviewMode(process.env) ? readSupportReviewerRole(process.env) : undefined;
  if (!target || !token) {
    console.error("Set the Discord application, guild, and support channel IDs and bot token in .env.");
    process.exitCode = 1;
    return;
  }
  if (mode !== "fixture" && mode !== "model") {
    console.error("Set RELAY_FINCH_REPLY_MODE to fixture or model.");
    process.exitCode = 1;
    return;
  }
  if (mode === "model" && !process.env.AI_GATEWAY_API_KEY?.trim()) {
    console.error("Set AI_GATEWAY_API_KEY to enable model replies.");
    process.exitCode = 1;
    return;
  }

  let webhook: SupportWebhookConfig;
  try {
    webhook = readSupportWebhookConfig(process.env);
  } catch {
    console.error("Set SUPPORT_WEBHOOK_URL and SUPPORT_WEBHOOK_SECRET in .env.");
    process.exitCode = 1;
    return;
  }

  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    allowedMentions: { parse: [] },
  });
  client.rest.setToken(token);

  client.once(Events.ClientReady, () => {
    console.log(`Relay Finch Support is listening for /ask in ${mode} mode${reviewerRoleId ? " and /report" : ""}.`);
  });
  client.on(Events.Error, () => {
    console.error("The Discord Gateway reported an error.");
  });
  client.on(Events.InteractionCreate, (interaction) => {
    if (interaction.isChatInputCommand() && interaction.commandName === askCommand.name) {
      void handleAsk(interaction, target, webhook, mode).catch(() => {
        console.error("Could not acknowledge the /ask interaction.");
      });
    } else if (interaction.isChatInputCommand() && interaction.commandName === reportCommand.name) {
      void handleReport(interaction, target, webhook, reviewerRoleId).catch(() => {
        console.error("Could not acknowledge the /report interaction.");
      });
    } else if (interaction.isButton()) {
      void handleReviewButton(interaction, target, webhook, reviewerRoleId).catch(() => {
        console.error("Could not acknowledge the review decision.");
      });
    }
  });

  try {
    await client.rest.post(Routes.applicationGuildCommands(target.applicationId, target.guildId), {
      body: askCommand.toJSON(),
    });
    if (reviewerRoleId) {
      await client.rest.post(Routes.applicationGuildCommands(target.applicationId, target.guildId), {
        body: reportCommand.toJSON(),
      });
    }
    await client.login(token);
  } catch (error) {
    await client.destroy();
    throw error;
  }

  process.once("SIGINT", () => void client.destroy());
  process.once("SIGTERM", () => void client.destroy());
}

if (import.meta.main) {
  void startBot().catch(() => {
    console.error("Could not register the Discord commands or connect the bot. Check the app and bot configuration.");
    process.exitCode = 1;
  });
}
