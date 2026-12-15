import { escapeMarkdown, type APIEmbed } from "discord.js";

export interface DigestSummary {
  questionCount: number;
  reportCount: number;
  recurringQuestions: Array<{ question: string; count: number }>;
  unresolvedReports: Array<{ title: string; status: "pending" | "approved" }>;
  unresolvedCount: number;
  filedIssues: Array<{ number: number; url: string; title: string }>;
  filedCount: number;
}

function cardText(value: string) {
  return escapeMarkdown(value.replace(/\s+/g, " ").trim().slice(0, 100));
}

export function buildDiscordDigestCard(summary: DigestSummary, start: string, end: string): APIEmbed {
  const formatDate = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
  const lastDay = new Date(`${end}T00:00:00Z`);
  lastDay.setUTCDate(lastDay.getUTCDate() - 1);
  const questionLines = summary.recurringQuestions.slice(0, 4)
    .map(({ question, count }) => `• ${cardText(question)} · ${count}`);
  const reportLines = summary.unresolvedReports.slice(0, 3)
    .map(({ title, status }) => `• ${cardText(title)} · ${status === "pending" ? "Awaiting review" : "Awaiting filing"}`);
  const issueLines = summary.filedIssues.slice(0, 3).map(({ number, url, title }) => {
    const label = `#${number} ${cardText(title)}`;
    const validIssue = /^https:\/\/github\.com\/[a-z\d-]+\/[a-z\d._-]+\/issues\/([1-9]\d*)$/i.exec(url);
    return `• ${validIssue?.[1] === String(number) ? `[${label}](${url})` : label}`;
  });

  return {
    title: "Relay Finch support digest",
    color: 0x5865f2,
    description: `**${formatDate.formatRange(new Date(`${start}T00:00:00Z`), lastDay)} UTC**\n` +
      `**${summary.questionCount}** questions · **${summary.reportCount}** review drafts`,
    fields: [
      { name: "Recurring questions", value: questionLines.join("\n") || "No topic was asked more than once." },
      { name: `Open reviews · ${summary.unresolvedCount}`, value: reportLines.join("\n") || "No reviews need follow-up." },
      { name: `Filed GitHub issues · ${summary.filedCount}`, value: issueLines.join("\n") || "No issues were filed in this period." },
    ],
    footer: { text: "Relay Finch Support · Trigger.dev" },
  };
}
