import { createHash } from "node:crypto";
import { DiscordMessageError, postDiscordSupportMessage } from "./discord-support-reply.ts";
import { buildDiscordDigestCard, type DigestSummary } from "./discord-digest-card.ts";
import { openSupportDatabase, ReviewStore } from "./review-store.ts";
import type { SupportTarget } from "./support-onboarding.ts";
import { discordInteractionTime } from "./support-question.ts";

export const digestDayMs = 86_400_000;
const retryPostWindowMs = 60_000;

function questionTopic(text: string): string {
  if (/\b(?:retry-after|retries|retry|429|5\d\d|backoff)\b/i.test(text)) return "Retry timing and attempts";
  if (/\b(?:signature|signing|hmac|raw body)\b/i.test(text)) return "Verify delivery signatures";
  if (/\b(?:deduplic\w*|duplicate\w*|delivery id|idempotenc\w*)\b/i.test(text)) return "Deduplicate deliveries";
  if (/\b(?:setup|quickstart|test event|receiver|204)\b/i.test(text)) return "Set up a receiver";
  return "Other";
}

function openDigestDatabase() {
  const db = openSupportDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS support_question_topics (
      interaction_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      asked_at_ms INTEGER NOT NULL,
      topic TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS support_question_topics_by_channel
      ON support_question_topics(guild_id, channel_id, asked_at_ms);
    CREATE TABLE IF NOT EXISTS support_digest_posts (
      digest_key TEXT PRIMARY KEY,
      attempted_at_ms INTEGER NOT NULL,
      message_id TEXT
    ) STRICT
  `);
  return db;
}

export function recordSupportQuestion(
  target: Pick<SupportTarget, "guildId" | "channelId">,
  id: string,
  text: string,
) {
  const askedAt = discordInteractionTime(id);
  if (askedAt === undefined) return;
  const db = openDigestDatabase();
  try {
    db.prepare(`
      INSERT INTO support_question_topics (interaction_id, guild_id, channel_id, asked_at_ms, topic)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(interaction_id) DO NOTHING
    `).run(id, target.guildId, target.channelId, askedAt, questionTopic(text));
  } finally {
    db.close();
  }
}

export function summarizeSupportDigest(
  target: Pick<SupportTarget, "guildId" | "channelId">,
  start: Date,
  end: Date,
): DigestSummary {
  const db = openDigestDatabase();
  let counts: Array<{ topic: string; count: number }>;
  try {
    counts = db.prepare(`
      SELECT topic, COUNT(*) AS count FROM support_question_topics
      WHERE guild_id = ? AND channel_id = ? AND asked_at_ms >= ? AND asked_at_ms < ?
      GROUP BY topic ORDER BY count DESC, topic
    `).all(target.guildId, target.channelId, start.getTime(), end.getTime()) as typeof counts;
  } finally {
    db.close();
  }
  const store = new ReviewStore();
  try {
    const reviews = store.listForDigest(target.guildId, target.channelId);
    const inWindow = (time: number | undefined) => time !== undefined &&
      time >= start.getTime() && time < end.getTime();
    const unresolvedReports: DigestSummary["unresolvedReports"] = [];
    const filedIssues = new Map<string, DigestSummary["filedIssues"][number]>();
    let reportCount = 0;
    for (const review of reviews) {
      const submittedAt = discordInteractionTime(review.id);
      if (inWindow(submittedAt)) reportCount++;
      if (submittedAt !== undefined && submittedAt < end.getTime() &&
          (review.status === "pending" || (review.status === "approved" && review.mode === "github"))) {
        unresolvedReports.push({ title: review.title, status: review.status });
      }
      if (review.status === "filed" && review.issue_url && review.issue_number &&
          inWindow(review.filed_at_ms ?? submittedAt)) {
        filedIssues.set(review.issue_url, { number: review.issue_number, url: review.issue_url, title: review.title });
      }
    }
    return {
      questionCount: counts.reduce((sum, entry) => sum + entry.count, 0),
      reportCount,
      recurringQuestions: counts
        .filter(({ topic, count }) => topic !== "Other" && count >= 2)
        .map(({ topic, count }) => ({ question: topic, count })),
      unresolvedCount: unresolvedReports.length,
      unresolvedReports: unresolvedReports.slice(0, 3),
      filedCount: filedIssues.size,
      filedIssues: [...filedIssues.values()].slice(0, 3),
    };
  } finally {
    store.close();
  }
}

export async function publishSupportDigest(
  target: SupportTarget,
  token: string,
  summary: DigestSummary,
  start: string,
  end: string,
) {
  const key = createHash("sha256").update(JSON.stringify([target.applicationId, target.channelId, start, end])).digest("hex");
  const embed = buildDiscordDigestCard(summary, start, end);
  const db = openDigestDatabase();
  try {
    const reservation = db.prepare(`
      INSERT INTO support_digest_posts (digest_key, attempted_at_ms) VALUES (?, ?)
      ON CONFLICT(digest_key) DO NOTHING
    `).run(key, Date.now());
    const saved = db.prepare("SELECT attempted_at_ms, message_id FROM support_digest_posts WHERE digest_key = ?")
      .get(key) as { attempted_at_ms: number; message_id: string | null };
    if (saved.message_id) return { status: "already-posted" as const, messageId: saved.message_id };
    if (Date.now() - saved.attempted_at_ms > retryPostWindowMs) {
      throw new Error("Check the support channel for the digest. The previous Discord post could not be confirmed.");
    }

    let messageId: string;
    try {
      messageId = await postDiscordSupportMessage(target.channelId, key.slice(0, 24), token, { embeds: [embed] });
    } catch (error) {
      if (reservation.changes === 1 && error instanceof DiscordMessageError &&
          [400, 401, 403, 404, 429].includes(error.status)) {
        db.prepare("DELETE FROM support_digest_posts WHERE digest_key = ? AND message_id IS NULL").run(key);
      }
      throw error;
    }
    db.prepare("UPDATE support_digest_posts SET message_id = ? WHERE digest_key = ?").run(messageId, key);
    return { status: "posted" as const, messageId };
  } finally {
    db.close();
  }
}
