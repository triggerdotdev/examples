import { randomBytes } from "node:crypto";
import { logger } from "@trigger.dev/sdk";
import { Resend } from "resend";

export function newCaseId(): string {
  return `pc_${randomBytes(6).toString("hex")}`;
}

export function newPurchaseOrderNumber(caseId: string): string {
  return `PO-${new Date().getUTCFullYear()}-${caseId.replace(/^pc_/, "").toUpperCase()}`;
}

export function threadTag(threadId: string): string {
  return `thread:${threadId}`;
}

export type EmailMode = "mock" | "resend";

export type InboundEmail = {
  id: string;
  inboxId?: string;
  direction: "inbound" | "outbound";
  from: string;
  to: string[];
  subject: string | null;
  text: string | null;
  html: string | null;
  received_at: string;
};

export type ReplyThreadRef = {
  inboxId: string;
  threadId: string;
  emailId: string;
};

let cachedClient: { apiKey: string; resend: Resend } | undefined;

function getResend(): Resend {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error("RESEND_API_KEY is required when EMAIL_MODE=resend");
  }
  if (!cachedClient || cachedClient.apiKey !== apiKey) {
    cachedClient = { apiKey, resend: new Resend(apiKey) };
  }
  return cachedClient.resend;
}

export function getEmailMode(): EmailMode {
  const raw = (process.env.EMAIL_MODE ?? "mock").trim().toLowerCase();
  return raw === "resend" ? "resend" : "mock";
}

export function isMockMode(): boolean {
  return getEmailMode() === "mock";
}

export async function sendEmail(input: {
  to: string;
  subject: string;
  text: string;
  idempotencyKey: string;
  replyToThread?: ReplyThreadRef;
  resolveThread?: boolean;
}): Promise<{ id: string; threadId: string }> {
  if (isMockMode()) {
    const id = `mock_${input.idempotencyKey}`;
    const threadId = input.replyToThread?.threadId ?? `mock_thread_${input.idempotencyKey}`;
    logger.info("Mock email (not sent)", {
      id,
      threadId,
      to: input.to,
      subject: input.subject,
      preview: input.text.slice(0, 300),
    });
    return { id, threadId };
  }

  const resend = getResend();

  if (input.replyToThread) {
    const thread = input.replyToThread;
    const { data, error } = await resend.inboxes.threads.emails.reply(
      {
        inboxId: thread.inboxId,
        threadId: thread.threadId,
        emailId: thread.emailId,
        text: input.text,
      },
      { idempotencyKey: input.idempotencyKey }
    );

    if (error || !data) {
      throw new Error(`Failed to reply in thread: ${error?.message ?? "no data"}`);
    }

    logger.info("Threaded reply sent via Resend Inbox", {
      id: data.id,
      to: input.to,
      threadId: thread.threadId,
    });
    return { id: data.id, threadId: thread.threadId };
  }

  const inboxId = requireInboxId();

  const { data: created, error: createError } = await resend.inboxes.drafts.create(
    {
      inboxId,
      to: [input.to],
      subject: input.subject,
      text: input.text,
    },
    { idempotencyKey: `${input.idempotencyKey}:draft` }
  );

  if (createError || !created) {
    throw new Error(`Failed to create inbox draft: ${createError?.message ?? "no data"}`);
  }

  const { data: sent, error: sendError } = await resend.inboxes.drafts.send(
    { inboxId, draftId: created.id },
    { idempotencyKey: input.idempotencyKey }
  );

  if (sendError && sendError.statusCode !== 409) {
    throw new Error(`Failed to send inbox draft: ${sendError.message}`);
  }

  if (input.resolveThread === false) {
    const emailId = sent?.id ?? created.id;
    logger.info("Email sent via Resend Inbox", {
      id: emailId,
      draftId: created.id,
      to: input.to,
      subject: input.subject,
    });
    return { id: emailId, threadId: "" };
  }

  const { emailId, threadId } = await resolveSentThread({
    inboxId,
    draftId: created.id,
    sentEmailId: sent?.id,
  });

  logger.info("Email sent via Resend Inbox", {
    id: emailId,
    draftId: created.id,
    threadId,
    to: input.to,
    subject: input.subject,
  });
  return { id: emailId, threadId };
}

const THREAD_RESOLVE_ATTEMPTS = 4;
const THREAD_RESOLVE_BASE_DELAY_MS = 500;

async function resolveSentThread(input: {
  inboxId: string;
  draftId: string;
  sentEmailId?: string;
}): Promise<{ emailId: string; threadId: string }> {
  const resend = getResend();
  let emailId = input.sentEmailId;
  let lastError: string | undefined;

  for (let attempt = 0; attempt < THREAD_RESOLVE_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await sleep(THREAD_RESOLVE_BASE_DELAY_MS * attempt);

    const { data: draft, error } = await resend.inboxes.drafts.get({
      inboxId: input.inboxId,
      draftId: input.draftId,
    });
    if (error) {
      lastError = error.message;
    } else if (draft) {
      emailId = emailId ?? draft.email_id ?? undefined;
      if (draft.thread_id && emailId) {
        return { emailId, threadId: draft.thread_id };
      }
    }

    if (attempt > 0 && emailId) {
      try {
        const threadId = await findThreadContainingEmail(input.inboxId, emailId);
        if (threadId) return { emailId, threadId };
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
  }

  throw new Error(
    `Sent inbox draft ${input.draftId} but could not resolve its thread_id` +
      (lastError ? `: ${lastError}` : "")
  );
}

async function findThreadContainingEmail(
  inboxId: string,
  emailId: string
): Promise<string | undefined> {
  const resend = getResend();
  const { data, error } = await resend.inboxes.threads.list({
    inboxId,
    folders: ["sent"],
    limit: 5,
  });
  if (error || !data) {
    throw new Error(`Failed to list inbox threads: ${error?.message ?? "no data"}`);
  }

  for (const thread of data.data) {
    const { data: emails, error: emailError } = await resend.inboxes.threads.emails.list({
      inboxId,
      threadId: thread.id,
      limit: 5,
    });
    if (emailError || !emails) {
      throw new Error(`Failed to list thread emails: ${emailError?.message ?? "no data"}`);
    }
    if (emails.data.some((message) => message.id === emailId)) return thread.id;
  }
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function requireInboxId(): string {
  const inboxId = process.env.RESEND_INBOX_ID?.trim();
  if (!inboxId) {
    throw new Error("RESEND_INBOX_ID is required when EMAIL_MODE=resend");
  }
  return inboxId;
}

export async function fetchInboundEmail(input: {
  inboxId: string;
  threadId: string;
  emailId: string;
}): Promise<InboundEmail> {
  const resend = getResend();
  const { data, error } = await resend.inboxes.threads.emails.get(input);
  if (error || !data) {
    throw new Error(`Failed to fetch inbound email: ${error?.message ?? "no data"}`);
  }
  return {
    id: data.id,
    inboxId: input.inboxId,
    direction: data.direction,
    from: data.from,
    to: data.to,
    subject: data.subject,
    text: data.text,
    html: data.html,
    received_at: data.received_at,
  };
}

export function bareAddress(raw: string): string {
  return (raw.match(/<([^<>]+)>/)?.[1] ?? raw).trim().toLowerCase();
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isAttributionHeader(line: string): boolean {
  return (
    /^On .+wrote:\s*$/i.test(line) ||
    /^-{2,}\s*Original Message\s*-{2,}\s*$/i.test(line) ||
    /^_{10,}\s*$/.test(line) ||
    /^Begin forwarded message:\s*$/i.test(line) ||
    /^From:\s+.*@\S+/i.test(line) ||
    /^Sent:\s+.+\d{4}/i.test(line) ||
    /^Subject:\s+\S/i.test(line) ||
    /^\S.*\b\d{4}\b.*\bby\b\s+\S+@\S+:\s*$/i.test(line)
  );
}

export function stripQuotedReply(text: string): string {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  const kept: string[] = [];

  for (const line of normalized.split("\n")) {
    const trimmed = line.trim();
    if (isAttributionHeader(trimmed)) {
      break;
    }
    if (!trimmed.startsWith(">")) kept.push(line);
  }

  const stripped = kept.join("\n").trim();

  const firstLine = normalized.split("\n").find((line) => line.trim() !== "") ?? "";
  const startsQuoted = firstLine.trimStart().startsWith(">");
  if (!hasSubstance(stripped) && startsQuoted) {
    const recovered = dequote(normalized);
    return hasSubstance(recovered) ? recovered : stripped;
  }

  return stripped;
}

function hasSubstance(text: string): boolean {
  const withoutSignature = text.split(/\n--\s*\n|^--\s*$/m)[0] ?? "";
  const body = withoutSignature
    .replace(/\n?Secured with [\s\S]*$/i, "")
    .replace(/https?:\/\/\S+/gi, "")
    .trim();
  const words = body.split(/\s+/).filter(Boolean).length;

  return (
    /[A-Za-z]{3,}/.test(body) &&
    (/\d/.test(body) ||
      /\b(approve(?:d)?|reject(?:ed)?|accept(?:ed)?|decline(?:d)?|agree(?:d)?|yes|no|okay|ok|proceed|ship|order|quote|price|deal)\b/i.test(
        body
      ) ||
      words >= 5)
  );
}

function dequote(text: string): string {
  const out: string[] = [];
  let started = false;
  let ended = false;

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith(">")) {
      if (started) {
        ended = true;
        break;
      }
      continue;
    }

    const content = trimmed.replace(/^>\s?/, "").trimEnd();
    if (started && (/^--\s*$/.test(content) || isAttributionHeader(content))) {
      ended = true;
      break;
    }
    if (content) {
      out.push(content);
      started = true;
    } else if (started) {
      out.push("");
    }
  }

  if (!started || !ended) return "";
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
