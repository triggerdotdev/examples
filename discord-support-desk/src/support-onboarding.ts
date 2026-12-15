export interface SupportTarget {
  applicationId: string;
  guildId: string;
  channelId: string;
}

type IgnoreReason =
  | "target-not-configured"
  | "not-an-authorization-event"
  | "not-a-guild-install"
  | "invalid-authorization-data"
  | "different-application"
  | "different-guild";

export type SupportOnboardingReceipt =
  | { status: "ignored"; reason: IgnoreReason }
  | {
      status: "ready";
      authorizedAt: string;
      guildId: string;
      supportChannelId: string;
      command: "/ask";
      product: "Relay Finch";
    };

export function isSnowflake(value: unknown): value is string {
  return typeof value === "string" && /^[1-9]\d{16,19}$/.test(value);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

export function readSupportTarget(env: NodeJS.ProcessEnv): SupportTarget | undefined {
  const {
    DISCORD_APPLICATION_ID: applicationId,
    DISCORD_GUILD_ID: guildId,
    DISCORD_SUPPORT_CHANNEL_ID: channelId,
  } = env;

  if (isSnowflake(applicationId) && isSnowflake(guildId) && isSnowflake(channelId)) {
    return { applicationId, guildId, channelId };
  }
}

export function planSupportOnboarding(
  payload: unknown,
  target: SupportTarget | undefined,
): SupportOnboardingReceipt {
  if (!target) return { status: "ignored", reason: "target-not-configured" };

  const envelope = asRecord(payload);
  const event = asRecord(envelope?.event);
  if (envelope?.version !== 1 || envelope.type !== 1 || event?.type !== "APPLICATION_AUTHORIZED") {
    return { status: "ignored", reason: "not-an-authorization-event" };
  }

  const data = asRecord(event.data);
  if (data?.integration_type !== 0) {
    return { status: "ignored", reason: "not-a-guild-install" };
  }

  const guild = asRecord(data.guild);
  const applicationId = envelope.application_id;
  const authorizedAt = event.timestamp;
  if (
    !isSnowflake(applicationId) ||
    !isSnowflake(guild?.id) ||
    typeof authorizedAt !== "string" ||
    !Number.isFinite(Date.parse(authorizedAt))
  ) {
    return { status: "ignored", reason: "invalid-authorization-data" };
  }
  if (applicationId !== target.applicationId) {
    return { status: "ignored", reason: "different-application" };
  }
  if (guild.id !== target.guildId) {
    return { status: "ignored", reason: "different-guild" };
  }

  return {
    status: "ready",
    authorizedAt,
    guildId: guild.id,
    supportChannelId: target.channelId,
    command: "/ask",
    product: "Relay Finch",
  };
}
