import assert from "node:assert/strict";
import test from "node:test";
import {
  bareAddress,
  getEmailMode,
  htmlToText,
  isMockMode,
  newCaseId,
  newPurchaseOrderNumber,
  requireInboxId,
  sendEmail,
  stripQuotedReply,
  threadTag,
} from "./email";
import { assertValidShopDomain } from "./shopify";
import {
  formatApprovalEmail,
  formatCounterofferEmail,
  formatPurchaseOrderEmail,
  formatQuestionReplyEmail,
  formatRfqEmail,
} from "./templates";

const harbor = { id: "sup_harbor", email: "sales@harbor-supply.example" };

test("mock mode logs emails locally and never sends real mail", async () => {
  const saved = process.env.EMAIL_MODE;
  process.env.EMAIL_MODE = "mock";
  try {
    assert.equal(getEmailMode(), "mock");
    assert.equal(isMockMode(), true);
    const sent = await sendEmail({
      to: harbor.email,
      subject: "RFQ",
      text: "Hi",
      idempotencyKey: "rfq-email:case1",
    });
    assert.equal(sent.id, "mock_rfq-email:case1");
    assert.equal(sent.threadId, "mock_thread_rfq-email:case1");
  } finally {
    if (saved === undefined) delete process.env.EMAIL_MODE;
    else process.env.EMAIL_MODE = saved;
  }
});

test("resend mode switches getEmailMode to resend", () => {
  const saved = process.env.EMAIL_MODE;
  process.env.EMAIL_MODE = "resend";
  try {
    assert.equal(getEmailMode(), "resend");
    assert.equal(isMockMode(), false);
  } finally {
    if (saved === undefined) delete process.env.EMAIL_MODE;
    else process.env.EMAIL_MODE = saved;
  }
});

test("bareAddress and waitpoint tags normalize display names and thread IDs", () => {
  assert.equal(bareAddress("Harbor Supply <Sales@Harbor.Example>"), "sales@harbor.example");
  assert.equal(bareAddress("owner@example.com"), "owner@example.com");
  assert.equal(threadTag("thr_123"), "thread:thr_123");
  const caseId = newCaseId();
  assert.match(caseId, /^pc_[0-9a-f]{12}$/);
  assert.match(newPurchaseOrderNumber(caseId), /^PO-\d{4}-[0-9A-F]{12}$/);
});

test("sendEmail reuses the thread id when replying", async () => {
  const saved = process.env.EMAIL_MODE;
  process.env.EMAIL_MODE = "mock";
  try {
    const sent = await sendEmail({
      to: harbor.email,
      subject: "Re: RFQ",
      text: "Counteroffer",
      idempotencyKey: "rfq-email:case2:2",
      replyToThread: { inboxId: "inbox_1", threadId: "thr_123", emailId: "eml_1" },
    });
    assert.equal(sent.id, "mock_rfq-email:case2:2");
    assert.equal(sent.threadId, "thr_123");
  } finally {
    if (saved === undefined) delete process.env.EMAIL_MODE;
    else process.env.EMAIL_MODE = saved;
  }
});

test("requireInboxId trims RESEND_INBOX_ID and fails loudly when missing", () => {
  const saved = process.env.RESEND_INBOX_ID;
  try {
    process.env.RESEND_INBOX_ID = "  inbox_123  ";
    assert.equal(requireInboxId(), "inbox_123");
    delete process.env.RESEND_INBOX_ID;
    assert.throws(() => requireInboxId(), /RESEND_INBOX_ID is required/);
  } finally {
    if (saved === undefined) delete process.env.RESEND_INBOX_ID;
    else process.env.RESEND_INBOX_ID = saved;
  }
});

test("stripQuotedReply drops quoted thread history", () => {
  const email = [
    "We can do $8.85 per unit, 5 day lead time.",
    "",
    "On Mon, Nov 22, 2026 at 9:00 AM Acme Procurement wrote:",
    "> Previous price was $9.50 per unit.",
  ].join("\n");

  assert.equal(stripQuotedReply(email), "We can do $8.85 per unit, 5 day lead time.");
});

test("stripQuotedReply recovers a fully-quoted reply (Tuta-style)", () => {
  const email = [
    ">",
    "> We can do $8.70/unit, 6 days — that's our best.",
    ">",
    ">",
    "-- ",
    "Secured with Tuta Mail:",
    "https://tuta.com/free-email",
    "",
    "Nov 30, 2026, 11:26 PM by procurement@acme-coffee.example:",
    "",
    "> We're looking to order 50 units.",
    ">",
    "> Please reply with your quote.",
  ].join("\n");

  const stripped = stripQuotedReply(email);
  assert.match(stripped, /\$8\.70\/unit/);
  assert.doesNotMatch(stripped, /\$9\.00/);
});

test("stripQuotedReply recovers quoted replies that end at a Tuta attribution", () => {
  const approve = [
    "> Approve. Looks good.",
    ">",
    "> -- ",
    "> Secured with Tuta Mail:",
    "> https://tuta.com/free-email",
    "",
    "Nov 30, 2026, 11:26 PM by procurement@acme-coffee.example:",
    "",
    "> We can do $9.00 per unit.",
  ].join("\n");
  assert.equal(stripQuotedReply(approve), "Approve. Looks good.");

  const price = [
    "> Sure, $8.70/unit it is.",
    "Nov 30, 2026, 11:26 PM by procurement@acme-coffee.example:",
    "",
    "> We can do $9.00 per unit.",
  ].join("\n");
  const stripped = stripQuotedReply(price);
  assert.match(stripped, /\$8\.70\/unit/);
  assert.doesNotMatch(stripped, /\$9\.00/);
});

test("stripQuotedReply keeps decision-only and non-numeric replies", () => {
  assert.equal(
    stripQuotedReply("Thanks, that works for us. Please proceed."),
    "Thanks, that works for us. Please proceed."
  );
  assert.equal(stripQuotedReply("APPROVE"), "APPROVE");
  assert.equal(stripQuotedReply("Yes, please ship."), "Yes, please ship.");
});

test("stripQuotedReply never promotes a quote-only message into a reply", () => {
  const stripped = stripQuotedReply(["> Old price was $9.00 per unit.", "> MOQ 50."].join("\n"));
  assert.equal(stripped, "");
  assert.doesNotMatch(stripped, /\$9\.00/);
});

test("stripQuotedReply keeps multiple quoted reply paragraphs but stops at the original", () => {
  const email = [
    "> We can do $8.70/unit.",
    ">",
    "> Shipping is included.",
    ">",
    "> On Mon, Nov 22, 2026 Acme Procurement wrote:",
    "> Old price was $9.00 per unit.",
  ].join("\n");

  const stripped = stripQuotedReply(email);
  assert.match(stripped, /\$8\.70\/unit/);
  assert.match(stripped, /Shipping is included\./);
  assert.doesNotMatch(stripped, /\$9\.00/);
});

test("stripQuotedReply keeps a short unquoted reply instead of recovering the quote", () => {
  const email = [
    "Sure",
    "",
    "> We can do $9.00/unit.",
    "",
    "-- ",
    "Harbor Supply",
  ].join("\n");

  const stripped = stripQuotedReply(email);
  assert.match(stripped, /^Sure/);
  assert.doesNotMatch(stripped, /\$9\.00/);
});

test("email templates render RFQ, counteroffer, question reply, and PO bodies cleanly", () => {
  const rfq = formatRfqEmail({
    supplierName: "Harbor Supply",
    storeName: "Acme Coffee Works",
    sku: "ESP-GASKET-58",
    productTitle: "58mm E61 Group Head Gasket",
    quantity: 50,
  });
  assert.match(rfq, /SKU: ESP-GASKET-58/);
  assert.match(rfq, /Quantity: 50 units/);

  const counter = formatCounterofferEmail({
    supplierName: "Harbor Supply",
    storeName: "Acme Coffee Works",
    productTitle: "58mm E61 Group Head Gasket",
    quantity: 50,
    targetUnitPrice: 8.5,
    targetLeadTimeDays: 5,
  });
  assert.match(counter, /a unit price of \$8\.50 and a lead time of 5 days/);

  const answerReply = formatQuestionReplyEmail({
    supplierName: "Harbor Supply",
    storeName: "Acme Coffee Works",
    sku: "ESP-GASKET-58",
    productTitle: "58mm E61 Group Head Gasket",
    quantity: 50,
    answer: "Delivery is to our San Francisco warehouse within 14 days.",
  });
  assert.match(answerReply, /Delivery is to our San Francisco warehouse within 14 days\./);
  assert.match(answerReply, /please reply with your quote for 50 × 58mm E61 Group Head Gasket/);

  const po = formatPurchaseOrderEmail({
    po: {
      number: "PO-2026-ABC123",
      caseId: "pc_abc123",
      supplierId: harbor.id,
      supplierName: "Harbor Supply",
      supplierEmail: harbor.email,
      sku: "ESP-GASKET-58",
      productTitle: "58mm E61 Group Head Gasket",
      quantity: 50,
      unitPrice: 8.5,
      shippingCost: 95,
      total: 520,
      leadTimeDays: 5,
      paymentTerms: "Net 15",
      requestedDeliveryDate: "2026-12-01",
      approvedBy: "owner@example.com",
      approvedAt: "2026-11-24T00:00:00.000Z",
      placedAt: "2026-11-24T00:00:01.000Z",
    },
    storeName: "Acme Coffee Works",
    storeAddress: "1450 Valencia St, San Francisco, CA 94110",
  });
  assert.match(po, /Purchase Order PO-2026-ABC123/);
  assert.match(po, /\n\nApproved by/);
});

test("formatApprovalEmail lists recommendation and all supplier quotes", () => {
  const email = formatApprovalEmail({
    inventory: {
      sku: "ESP-GASKET-58",
      productTitle: "58mm E61 Group Head Gasket",
      inventoryItemId: "gid://shopify/InventoryItem/1",
      locationId: "gid://shopify/Location/1",
      available: 12,
      source: "catalog",
    },
    recommendation: {
      supplierId: harbor.id,
      supplierName: "Harbor Supply Co.",
      unitPrice: 8.75,
      quantity: 50,
      leadTimeDays: 6,
      shippingCost: 95,
      total: 532.5,
      paymentTerms: "Net 15",
      rationale: "Lowest landed cost and fastest lead time.",
      risks: ["Net 15 terms"],
    },
    quotes: [
      {
        supplierId: harbor.id,
        supplierName: "Harbor Supply Co.",
        unitPrice: 8.75,
        currency: "USD",
        moq: 50,
        leadTimeDays: 6,
        shippingCost: 95,
        paymentTerms: "Net 15",
        notes: "",
        round: 2,
      },
    ],
  });

  assert.match(email, /Harbor Supply Co\./);
  assert.match(email, /\$532\.50 USD/);
  assert.match(email, /Reply APPROVE or REJECT/);
  assert.match(email, /\n\nAll quotes:/);
});

test("htmlToText preserves line breaks, drops style blocks, and lets stripQuotedReply work", () => {
  const html = [
    "<style>.sig { color: gray; }</style>",
    "<div>We can do $8.60/unit &amp; 5 days lead time.<br>Shipping is $80.</div>",
    "<div>On Mon, Nov 22, 2026 Acme Procurement wrote:</div>",
    "<blockquote>Old price was $9.50/unit.</blockquote>",
  ].join("");

  const text = stripQuotedReply(htmlToText(html));
  assert.match(text, /\$8\.60\/unit & 5 days lead time\./);
  assert.match(text, /Shipping is \$80\./);
  assert.doesNotMatch(text, /color: gray/);
  assert.doesNotMatch(text, /\$9\.50/);
});

test("assertValidShopDomain rejects malformed or mismatched Shopify domains", () => {
  const saved = process.env.SHOPIFY_STORE_DOMAIN;
  try {
    delete process.env.SHOPIFY_STORE_DOMAIN;
    assert.equal(assertValidShopDomain("Acme-Coffee.myshopify.com"), "acme-coffee.myshopify.com");
    assert.throws(() => assertValidShopDomain("evil.com/path#"), /Invalid Shopify shop domain/);
    assert.throws(() => assertValidShopDomain("store.example.com"), /Invalid Shopify shop domain/);

    process.env.SHOPIFY_STORE_DOMAIN = "acme-coffee.myshopify.com";
    assert.equal(assertValidShopDomain("acme-coffee.myshopify.com"), "acme-coffee.myshopify.com");
    assert.throws(
      () => assertValidShopDomain("other-store.myshopify.com"),
      /Unexpected Shopify shop domain/
    );
  } finally {
    if (saved === undefined) delete process.env.SHOPIFY_STORE_DOMAIN;
    else process.env.SHOPIFY_STORE_DOMAIN = saved;
  }
});
