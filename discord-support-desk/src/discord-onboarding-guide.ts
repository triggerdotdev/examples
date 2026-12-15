import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { escapeMarkdown, type APIEmbed } from "discord.js";
import { registerDiscordAsk } from "./discord-ask-command.ts";
import { DiscordMessageError, postDiscordSupportMessage } from "./discord-support-reply.ts";
import { listOpenGitHubIssues, readGitHubReviewConfig, type GitHubIssueSummary } from "./github-review-issues.ts";
import { getRelayFinchDoc, relayFinchDocIds } from "./relay-finch-knowledge.ts";
import type { SupportTarget } from "./support-onboarding.ts";

const guideNotes = {
  "getting-started": "Set up a test receiver and return HTTP `204` once the event is recorded.",
  signing: "Keep the raw request body for signature verification.",
  retries: "Use the delivery ID to recognize a retry of an event you already processed.",
};

function buildStarterGuide(issues: GitHubIssueSummary[] | undefined): APIEmbed {
  const docs = relayFinchDocIds.map((id) => {
    const doc = getRelayFinchDoc(id);
    if (!doc?.contents.trim()) throw new Error(`The Relay Finch guide "${id}" is missing or empty.`);
    return `**${doc.title}** · \`${doc.path}\`\n${guideNotes[id]}`;
  });
  const issueLinks = issues?.map(({ number, title, url }) => {
    const label = escapeMarkdown(title.replace(/\s+/g, " ").trim().slice(0, 100));
    return `- [#${number} ${label}](${url})`;
  }).join("\n");

  return {
    color: 0x5865f2,
    title: "Relay Finch support is ready",
    description: "Use `/ask` in this channel for a reply with sources from the Relay Finch guides.",
    fields: [
      { name: "Start with the guides", value: docs.join("\n\n") },
      { name: "Open GitHub issues", value: issueLinks || (issues ? "No open issues found." : "Connect a GitHub issue repository to show open issues.") },
    ],
    footer: { text: "Discord app install · Trigger.dev" },
  };
}

interface GuideRecord {
  attempted_at: number;
  command_id: string;
  message_id: string | null;
}

export async function completeDiscordOnboarding(
  target: SupportTarget,
  authorizedAt: string,
  token: string,
  databasePath: string,
) {
  const key = createHash("sha256")
    .update(JSON.stringify([target.applicationId, target.guildId, target.channelId, authorizedAt]))
    .digest("hex");
  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(databasePath, { timeout: 5_000 });
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS onboarding_guides (
        install_key TEXT PRIMARY KEY NOT NULL,
        attempted_at INTEGER NOT NULL,
        command_id TEXT NOT NULL,
        message_id TEXT
      ) STRICT
    `);
    const readGuide = db.prepare("SELECT attempted_at, command_id, message_id FROM onboarding_guides WHERE install_key = ?");
    const saved = readGuide.get(key) as GuideRecord | undefined;
    if (saved?.message_id) {
      return { status: "already-onboarded" as const, commandId: saved.command_id, messageId: saved.message_id };
    }

    const github = readGitHubReviewConfig();
    const issues = github ? await listOpenGitHubIssues(github) : undefined;
    const embed = buildStarterGuide(issues);
    const commandId = saved?.command_id ?? await registerDiscordAsk(target, token);
    const reservation = db.prepare(`
      INSERT INTO onboarding_guides (install_key, attempted_at, command_id) VALUES (?, ?, ?)
      ON CONFLICT(install_key) DO NOTHING
    `).run(key, Date.now(), commandId);
    const guide = readGuide.get(key) as GuideRecord | undefined;
    if (!guide) throw new Error("The starter guide post could not be reserved.");
    if (guide.message_id) {
      return { status: "already-onboarded" as const, commandId: guide.command_id, messageId: guide.message_id };
    }
    // Discord checks the nonce for a few minutes. Keep retries well within that window.
    if (Date.now() - guide.attempted_at > 60_000) {
      throw new Error("Check the support channel for the starter guide before retrying this installation. The previous post could not be confirmed.");
    }

    let messageId: string;
    try {
      messageId = await postDiscordSupportMessage(target.channelId, key.slice(0, 24), token, { embeds: [embed] });
    } catch (error) {
      // A known rejection on the first post leaves no message to reconcile.
      if (reservation.changes === 1 && error instanceof DiscordMessageError &&
          [400, 401, 403, 404, 429].includes(error.status)) {
        db.prepare("DELETE FROM onboarding_guides WHERE install_key = ? AND message_id IS NULL").run(key);
      }
      throw error;
    }

    db.prepare("UPDATE onboarding_guides SET message_id = ? WHERE install_key = ?").run(messageId, key);
    return { status: "onboarded" as const, commandId: guide.command_id, messageId, openIssuesShown: issues?.length };
  } finally {
    db.close();
  }
}
