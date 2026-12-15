import { logger, task, wait } from "@trigger.dev/sdk";
import { SUPPLIERS } from "../lib/catalog";
import {
  bareAddress,
  fetchInboundEmail,
  htmlToText,
  stripQuotedReply,
  threadTag,
  type InboundEmail,
} from "../lib/email";
import type { InboundReply } from "../lib/types";

const TOKEN_LOOKUP_ATTEMPTS = 5;
const TOKEN_LOOKUP_DELAY_SECONDS = 2;

export async function findWaitingToken(input: {
  threadId: string;
  tokenId?: string;
}): Promise<{ id: string; tags: string[] } | undefined> {
  if (input.tokenId) {
    const token = await wait.retrieveToken(input.tokenId);
    return token.status === "WAITING" ? { id: token.id, tags: token.tags } : undefined;
  }

  for await (const token of wait.listTokens({
    status: "WAITING",
    tags: [threadTag(input.threadId)],
  })) {
    return { id: token.id, tags: token.tags };
  }
  return undefined;
}

async function findWaitingTokenWithRetry(input: {
  threadId: string;
  tokenId?: string;
}): Promise<{ id: string; tags: string[] } | undefined> {
  let found = await findWaitingToken(input);
  for (let attempt = 1; !found && !input.tokenId && attempt < TOKEN_LOOKUP_ATTEMPTS; attempt += 1) {
    await wait.for({ seconds: TOKEN_LOOKUP_DELAY_SECONDS });
    found = await findWaitingToken(input);
  }
  return found;
}

function tagValue(tags: string[], prefix: string): string | undefined {
  const match = tags.find((t) => t.startsWith(`${prefix}:`));
  return match ? match.slice(prefix.length + 1) : undefined;
}

function expectedSenderForToken(tags: string[]): string | undefined {
  const kind = tagValue(tags, "kind");
  if (kind === "approval") {
    return bareAddress(process.env.OWNER_EMAIL || "owner@example.com");
  }
  if (kind === "rfq") {
    const supplierId = tagValue(tags, "supplier");
    const supplier = supplierId ? SUPPLIERS[supplierId] : undefined;
    return supplier ? bareAddress(supplier.email) : undefined;
  }
  return undefined;
}

export const ingestInboundEmailTask = task({
  id: "ingest-inbound-email",
  concurrency: { total: 20 },
  run: async (payload: {
    inboxId: string;
    threadId: string;
    emailId: string;
    tokenId?: string;
    mockEmail?: InboundEmail;
  }) => {
    const email = payload.mockEmail ?? (await fetchInboundEmail(payload));
    if (email.direction === "outbound") {
      return { status: "ignored" as const, reason: "outbound" };
    }

    const sender = bareAddress(email.from);
    const subject = email.subject ?? "";
    const rawBody = email.text?.trim() || (email.html ? htmlToText(email.html) : "");
    const text = stripQuotedReply(rawBody);

    const token = await findWaitingTokenWithRetry({
      threadId: payload.threadId,
      tokenId: payload.tokenId,
    });
    if (!token) {
      logger.warn("Ignoring inbound email with no open waitpoint", {
        threadId: payload.threadId,
        sender,
        emailId: email.id,
      });
      return { status: "ignored" as const, reason: "no-open-request" };
    }

    const expectedSender = expectedSenderForToken(token.tags);
    if (expectedSender && sender !== expectedSender) {
      logger.warn("Ignoring inbound email from unexpected sender", {
        threadId: payload.threadId,
        sender,
        expectedSender,
        emailId: email.id,
      });
      return { status: "ignored" as const, reason: "unexpected-sender" };
    }

    if (process.env.DEMO_FAIL_EMAIL_INGESTION === "1") {
      throw new Error("DEMO_FAIL_EMAIL_INGESTION=1: simulated ingestion failure for bulk replay");
    }

    const reply: InboundReply = {
      emailId: email.id,
      inboxId: payload.inboxId,
      threadId: payload.threadId,
      from: sender,
      subject,
      text,
    };

    await wait.completeToken<InboundReply>(token.id, reply);

    const caseId = tagValue(token.tags, "case");
    const kind = tagValue(token.tags, "kind") as "rfq" | "approval" | undefined;
    const supplierId = tagValue(token.tags, "supplier");
    const round = tagValue(token.tags, "round");

    logger.info("Completed email waitpoint", {
      tokenId: token.id,
      threadId: payload.threadId,
      caseId,
      kind,
      supplierId,
      round,
    });

    return {
      status: "completed" as const,
      kind,
      caseId,
      threadId: payload.threadId,
      tokenId: token.id,
    };
  },
});
