import { logger, metadata, task, tasks, wait } from "@trigger.dev/sdk";
import { runNegotiationAgent, type SupplierEmailOutcome } from "../lib/agent";
import { isMockMode, sendEmail, threadTag } from "../lib/email";
import { modelCallLimit } from "../lib/limits";
import {
  formatCounterofferEmail,
  formatQuestionReplyEmail,
  formatRfqEmail,
} from "../lib/templates";
import type {
  CatalogProduct,
  InboundReply,
  Supplier,
  SupplierQuote,
} from "../lib/types";

const STORE_NAME = process.env.STORE_NAME || "Acme Coffee Works";
const MAX_NEGOTIATION_ROUNDS = 2;
const REPLY_TIMEOUT = "48h";

export type SupplierNegotiationResult = {
  supplierId: string;
  supplierName: string;
  status: "quoted" | "no_response" | "declined";
  finalQuote?: SupplierQuote;
  log: string;
};

export const negotiateWithSupplierTask = task({
  id: "negotiate-with-supplier",
  concurrency: modelCallLimit,
  retry: { maxAttempts: 1 },
  run: async (payload: {
    caseId: string;
    supplier: Supplier;
    product: CatalogProduct;
    orderQuantity: number;
  }): Promise<SupplierNegotiationResult> => {
    const { caseId, supplier, product, orderQuantity } = payload;
    let round = 0;
    let inFlight = false;
    let lastReply: InboundReply | undefined;

    metadata
      .set("caseId", caseId)
      .set("supplierId", supplier.id)
      .set("supplierName", supplier.name)
      .set("sku", product.sku);

    function createWaitToken(threadId: string) {
      return wait.createToken({
        timeout: isMockMode() ? "5m" : REPLY_TIMEOUT,
        idempotencyKey: `rfq:${caseId}:${supplier.id}:${round}`,
        tags: [
          "procurement",
          "kind:rfq",
          `case:${caseId}`,
          `supplier:${supplier.id}`,
          `round:${round}`,
          threadTag(threadId),
        ],
      });
    }

    async function sendAndWait(text: string): Promise<SupplierEmailOutcome> {
      if (inFlight || round >= MAX_NEGOTIATION_ROUNDS) {
        return {
          rejected: true,
          round,
          reason: "No additional outbound emails are allowed; call finishNegotiation now.",
        };
      }
      inFlight = true;
      round += 1;
      metadata.set("round", round);

      try {
        const subject =
          round === 1
            ? `Quote request: ${orderQuantity} × ${product.title}`
            : `Re: Quote request: ${orderQuantity} × ${product.title}`;

        const replyThread =
          lastReply?.inboxId && lastReply?.threadId
            ? {
                inboxId: lastReply.inboxId,
                threadId: lastReply.threadId,
                emailId: lastReply.emailId,
              }
            : undefined;

        const preCreatedToken = replyThread
          ? await createWaitToken(replyThread.threadId)
          : undefined;

        const sent = await sendEmail({
          to: supplier.email,
          subject,
          text: text.trim(),
          idempotencyKey: `rfq-email:${caseId}:${supplier.id}:${round}`,
          replyToThread: replyThread,
        });

        const token = preCreatedToken ?? (await createWaitToken(sent.threadId));

        if (isMockMode()) {
          await tasks.trigger(
            "simulate-supplier-reply",
            {
              tokenId: token.id,
              threadId: sent.threadId,
              supplierId: supplier.id,
              sku: product.sku,
              round,
              subject,
            },
            { delay: "3s", idempotencyKey: `sim-reply:${token.id}` }
          );
        }

        const waited = await wait.forToken<InboundReply>(token.id);
        if (!waited.ok) {
          logger.warn("Supplier timed out", { caseId, supplierId: supplier.id, round });
          return { timedOut: true, round };
        }

        lastReply = waited.output;
        return { timedOut: false, round, replyText: waited.output.text };
      } finally {
        inFlight = false;
      }
    }

    const initial = await sendAndWait(
      formatRfqEmail({
        supplierName: supplier.name,
        storeName: STORE_NAME,
        sku: product.sku,
        productTitle: product.title,
        quantity: orderQuantity,
      })
    );

    if ("rejected" in initial || initial.timedOut) {
      return {
        supplierId: supplier.id,
        supplierName: supplier.name,
        status: "no_response",
        log: "No reply before deadline.",
      };
    }

    const outcome = await runNegotiationAgent({
      supplier,
      product,
      orderQuantity,
      initialReplyText: initial.replyText,
      maxRounds: MAX_NEGOTIATION_ROUNDS,
      getRoundsUsed: () => round,
      onSendCounteroffer: ({ targetUnitPrice, targetLeadTimeDays }) =>
        sendAndWait(
          formatCounterofferEmail({
            supplierName: supplier.name,
            storeName: STORE_NAME,
            productTitle: product.title,
            quantity: orderQuantity,
            targetUnitPrice,
            targetLeadTimeDays,
          })
        ),
      onAnswerQuestion: ({ answer }) =>
        sendAndWait(
          formatQuestionReplyEmail({
            supplierName: supplier.name,
            storeName: STORE_NAME,
            sku: product.sku,
            productTitle: product.title,
            quantity: orderQuantity,
            answer,
          })
        ),
    });

    return {
      supplierId: supplier.id,
      supplierName: supplier.name,
      ...outcome,
    };
  },
});
