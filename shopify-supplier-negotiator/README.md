# Shopify Supplier Negotiator

An autonomous procurement agent for a Shopify store built with **Trigger.dev**, **Resend**, and the **Vercel AI SDK**.

When a Shopify `inventory_levels/update` webhook reports that stock has dropped to or below a SKU's reorder point, the agent loads the SKU's approved supplier panel from `src/lib/catalog.ts`, emails suppliers for quotes, negotiates counteroffers in parallel, compares landed costs, lead times, and MOQ fit, and **waits for the store owner to reply `APPROVE` by email** before issuing a purchase order.

> [!IMPORTANT]
> **Safe by default:** `EMAIL_MODE=mock` is the default configuration. Outbound emails are logged in the run trace without sending real mail, and helper tasks feed realistic replies through the same `ingest-inbound-email` router, `ToolLoopAgent`, and Trigger.dev waitpoint tokens used in production. Switch to `EMAIL_MODE=resend` when you want to send and receive real emails via Resend.

## Trigger.dev primitives used

- **Task:** A durable TypeScript background function with automatic retries and checkpointed state.
- **Webhook endpoint:** A hosted URL that verifies Shopify HMAC-SHA256 and Resend Svix signatures, deduplicates deliveries, and acknowledges within provider timeouts before running handlers.
- **Waitpoint token:** Suspends a running task for hours or days at zero compute cost until an inbound email webhook completes the token.
- **Concurrency limit and `concurrencyKey`:** Caps Shopify Admin GraphQL enrichment calls per store (`shopifyApiLimit`) and shares an LLM concurrency cap (`modelCallLimit`) across `negotiate-with-supplier` and `procurement-case`.
- **Idempotency key and bulk replay:** Prevents duplicate procurement cases, RFQs, and purchase orders when webhooks retry or failed runs are replayed in bulk. Per-supplier negotiation runs get their own idempotency keys, while procurement and negotiation tasks opt out of automatic retries (`retry: { maxAttempts: 1 }`) so an automatic retry can never resend email.

## Architecture overview

### End-to-end procurement flow

```mermaid
flowchart TD
    A["Shopify stock drops<br/>below reorder point"] --> B["Start procurement case<br/>Pick up to 3 suppliers"]
    B -->|"batchTriggerAndWait"| NEG

    subgraph NEG["Per-supplier negotiation (parallel child tasks)"]
        direction LR
        C1["Email RFQ or<br/>counteroffer"] --> C2[["Pause on waitpoint<br/>up to 48h ($0 compute)"]]
        C2 --> C3{"AI evaluates quote"}
        C3 -->|"Counteroffer"| C1
    end

    NEG -->|"Quotes collected"| D["AI compares quotes<br/>& recommends winner"]
    D -->|"No valid quotes"| NQ(["Case closed: no_quotes"])
    D -->|"Winner recommended"| E[["Email owner & pause<br/>up to 7d ($0 compute)"]]
    E -->|"APPROVE"| F(["Send Purchase Order<br/>Status: ordered"])
    E -->|"REJECT or timeout"| G(["Case closed: rejected"])
```

### Zero-compute email waiting and correlation

Both supplier negotiations and owner approvals send the outbound email through the Resend Inbox, create a waitpoint token tagged with Resend's `thread_id` (`thread:<threadId>`), and pause with `wait.forToken()`. When an inbound reply arrives, `ingest-inbound-email` looks up the waiting token by its `thread:<threadId>` tag via `wait.listTokens()` and resumes the paused run:

```mermaid
sequenceDiagram
    autonumber
    participant Task as Trigger.dev Task
    participant WT as Trigger.dev Waitpoints
    participant Person as Supplier or Owner
    participant Ingest as Resend Webhook + Ingest Task

    Task->>Person: Send outbound email via Resend Inbox (returns thread_id)
    Task->>WT: Create waitpoint token tagged thread:<thread_id>
    Note over Task: Task pauses on waitpoint ($0 compute)
    Person->>Ingest: Reply to email (inbox.email.received with thread_id)
    Ingest->>WT: wait.listTokens({ status: "WAITING", tags: ["thread:<thread_id>"] })
    Ingest->>Ingest: Verify sender matches owner or tagged supplier
    Ingest->>Task: Complete waitpoint token with cleaned reply text
```

1. **Waitpoint and thread correlation:** `negotiate-with-supplier` and `procurement-case` send through the Resend Inbox and create a Trigger.dev waitpoint token tagged with `thread:<threadId>`. On follow-up supplier rounds (`replyToThread` is set), the `thread_id` is already known so the token is created before sending; on initial sends, `sendEmail` resolves the new `thread_id` synchronously from the message we just sent (matched by email id, never by sender) and creates the token right after, while `ingest-inbound-email` retries briefly if a reply races token creation. Matching is by our own outbound message's identity, so replies can't cross between concurrent cases. Fire-and-forget sends (the purchase order and owner confirmation) pass `resolveThread: false` and skip thread resolution entirely. Case progress, quotes, recommendations, and purchase orders are recorded directly on Trigger.dev run `metadata`.
2. **Inbound routing by `thread_id` and sender:** When a reply arrives, `ingest-inbound-email` receives `thread_id` from the `inbox.email.received` webhook payload, fetches the email from Resend, converts HTML bodies to text (preserving line breaks and dropping `<style>`/`<script>`), strips quoted history, finds the waiting token with `wait.listTokens({ status: "WAITING", tags: [threadTag(threadId)] })`, verifies the sender is the expected owner (approvals) or the supplier tagged on the token (RFQs), and completes the waitpoint with the cleaned reply. Matching is thread-first, and a mismatched sender is ignored, so concurrent approval threads can never cross and random inbound mail cannot approve an order. Follow-up replies in `resend` mode use `resend.inboxes.threads.emails.reply()` to preserve email threading.
3. **Focused AI judgment:** Reorder triggers (`available <= reorderPoint`) and order quantities (`reorderQuantity`) live on each product in `src/lib/catalog.ts`. Each supplier negotiation runs a Vercel AI SDK `ToolLoopAgent` (`src/lib/agent.ts`) with `sendCounteroffer`, `answerQuestion`, and `finishNegotiation` tools (controlled by `stopWhen` and `prepareStep`), while `recommendSupplier` and `classifyOwnerReply` handle winner selection and owner approval replies. The negotiator disables parallel tool calls and guards `sendAndWait` with an in-flight flag plus a round cap so the model can never send two emails in one step or exceed the two-round limit. `recommendSupplier` weighs total landed cost, lead time, and MOQ fit; if the model picks an unknown supplier, it falls back to the lowest landed cost quote with a deterministic rationale.
4. **Identical pipeline across `mock` and `resend` modes:** Simulated replies in `src/trigger/demo.ts` pass through the same `ingest-inbound-email` router, `wait.completeToken()` calls, and AI SDK agents as live Resend webhooks.

## Project structure

```text
shopify-supplier-negotiator/
├── trigger.config.ts                  # Trigger.dev project and worker config
├── src/
│   ├── trigger/
│   │   ├── shopify-webhooks.ts        # Hosted Shopify webhook endpoint & subscriber
│   │   ├── resend-webhooks.ts         # Hosted Resend Inbox webhook endpoint & subscriber
│   │   ├── inventory-evaluation.ts    # SKU enrichment & deterministic reorder check
│   │   ├── procurement.ts             # Main durable procurement orchestrator
│   │   ├── supplier-negotiation.ts    # Per-supplier negotiation child task
│   │   ├── email-ingestion.ts         # Resend-to-waitpoint email router
│   │   └── demo.ts                    # Local stockout and reply simulation tasks
│   └── lib/
│       ├── agent.ts                   # Vercel AI SDK ToolLoopAgent, outputs & OTel
│       ├── email.ts                   # Resend helpers, threading, HTML-to-text & waitpoint tags
│       ├── templates.ts               # Deterministic outbound email templates
│       ├── shopify.ts                 # Shopify Admin GraphQL SKU enrichment
│       ├── limits.ts                  # Named Trigger.dev concurrency limits
│       ├── catalog.ts                 # Demo catalog & suppliers
│       ├── types.ts                   # JSON-serializable domain types
│       └── email.test.ts              # Unit tests for email modes, tags & templates
```

## Quick start

### 1. Install dependencies, configure your Trigger.dev project ref, and create `.env.local`

Requires **Node.js 22 or later**:

```bash
npm install
cp .env.example .env.local
```

Go to [cloud.trigger.dev](https://cloud.trigger.dev), create a project, open **Project Settings**, copy your **Project ref** (`proj_...`), and set it as `project` in `trigger.config.ts`:

```ts
// trigger.config.ts
export default defineConfig({
  project: "proj_your_project_ref_here",
  // ...
});
```

Set the required variables in `.env.local`:

```bash
OPENAI_API_KEY=sk-...
AI_MODEL=gpt-6.1-terra
OWNER_EMAIL=you@example.com
EMAIL_MODE=mock
```

Optional variables:

- `OPENAI_BASE_URL`: Custom base URL for an OpenAI-compatible gateway.
- `SHOPIFY_STORE_DOMAIN` and `SHOPIFY_ADMIN_ACCESS_TOKEN`: Enables live Shopify Admin GraphQL enrichment. The webhook-supplied shop domain is validated as `<store>.myshopify.com` and must match `SHOPIFY_STORE_DOMAIN` before any Admin API request is made.
- `RESEND_API_KEY` and `RESEND_INBOX_ID`: Enables real email sending and inbound email fetching (`EMAIL_MODE=resend`). The inbox's own address is the From/Reply-To for every thread.

### 2. Verify typecheck and unit tests

```bash
npm run typecheck
npm test
```

### 3. Start the worker and trigger a stockout

Start the local worker:

```bash
npm run dev
```

In a second terminal, trigger a simulated stockout for `ESP-GASKET-58`:

```bash
npm run demo:stockout
```

Open the **`procurement-case`** run in the Trigger.dev dashboard to inspect the live run `metadata` (`status`, `recommended`, `poNumber`, and full `case` object) and the final output payload.

You can also trigger other SKUs or simulate a rejected owner reply:

```bash
# Trigger a stockout for 64mm flat burrs
npx trigger.dev tasks trigger simulate-inventory-low \
  --payload '{"sku":"BURRS-64"}'

# Simulate an owner rejection for an open approval waitpoint
npx trigger.dev tasks trigger simulate-owner-reply \
  --payload '{"tokenId":"waitpoint_...","replyText":"Reject. Too expensive this month."}'
```

## Bulk replay drill

1. Set `DEMO_FAIL_EMAIL_INGESTION=1` in `.env.local` and restart `npm run dev`.
2. Run `npm run demo:stockout`. Inbound email ingestion fails while `negotiate-with-supplier` stays paused on its waitpoint token.
3. Remove `DEMO_FAIL_EMAIL_INGESTION` from `.env.local` and restart `npm run dev`.
4. In the Trigger.dev dashboard, filter failed `ingest-inbound-email` runs and click **Replay**.

The replayed runs complete the waiting tokens, resume the paused negotiations, and finish the case as `ordered` with zero duplicate RFQs or purchase orders. (In `EMAIL_MODE=mock`, RFQ waitpoints expire after 5 minutes, so run step 4 within 5 minutes of triggering the stockout.)

## What a live run looks like

With `EMAIL_MODE=resend`, a single stockout on `ESP-GASKET-58` runs the full loop: three parallel negotiations, one counteroffer round, an owner approval, and a purchase order for `$492.50`.

The run tree shows the parallel `negotiate-with-supplier` children, the `ingest-inbound-email` runs that complete each waitpoint, and the expanded `ToolLoopAgent` and tool spans:

![Negotiation run trace with the AI SDK ToolLoopAgent and tool spans](screenshots/run-trace.png)

The owner receives one email with the recommended supplier, the reasoning, and all three quotes, then replies `APPROVE` with a delivery note:

![Approval email with the quote comparison and the owner's APPROVE reply](screenshots/approval.png)

`procurement-case` classifies the reply, sends the purchase order, and finishes as `ordered`:

![Procurement case run after owner approval showing the purchase order placed](screenshots/post-approval-run.png)

![Purchase order email produced by the agent](screenshots/result.png)

## Deploying with live Shopify and Resend

1. **Shopify Admin API token:** In Shopify Admin, go to **Settings > Apps > Develop apps > Create an app**, open **Configuration > Admin API integration**, enable `read_inventory` and `read_products`, click **Save**, and click **Install app**. Under **API credentials > Admin API access token**, click **Reveal token once** and set `SHOPIFY_STORE_DOMAIN` and `SHOPIFY_ADMIN_ACCESS_TOKEN`. (If your store routes **Develop apps** to the 2026 Shopify Dev Dashboard instead, create and install the app there and request a 24-hour `shpat_...` token from `POST https://<shop>.myshopify.com/admin/oauth/access_token` with `grant_type: "client_credentials"`.)
2. **Shopify webhook (Admin UI):** In Shopify Admin, go to **Settings > Notifications > Webhooks > Create webhook**, choose **Event: Inventory levels update**, **Format: JSON**, paste the Trigger.dev `shopify` webhook URL, and click **Save**. Copy the signing secret shown at the bottom of the **Webhooks** page into the `shopify` endpoint in Trigger.dev.

   ![Shopify webhook settings with the Trigger.dev endpoint URL](screenshots/provider-settings.png)

3. **Product catalog & suppliers:** Update `src/lib/catalog.ts` so `PRODUCTS` includes your Shopify product SKU(s) and set `SUPPLIER_EMAIL_1`, `SUPPLIER_EMAIL_2`, and `SUPPLIER_EMAIL_3` (or update `SUPPLIERS` in `src/lib/catalog.ts`) with real supplier or test email addresses instead of `.example` placeholders.
4. **Resend:** Verify your domain, create a Resend Inbox, register the Trigger.dev `resend` webhook URL for `inbox.email.received`, and paste the Svix signing secret into Trigger.dev. Set `RESEND_API_KEY`, `RESEND_INBOX_ID` (the inbox that sends and receives every thread), `OWNER_EMAIL`, `SUPPLIER_EMAIL_1..3`, and `EMAIL_MODE=resend`.
5. **Deploy:** In the Trigger.dev dashboard (**Environment Variables**), set all required production variables (`OPENAI_API_KEY`, `OPENAI_BASE_URL` if used, `AI_MODEL`, `OWNER_EMAIL`, `SUPPLIER_EMAIL_1`, `SUPPLIER_EMAIL_2`, `SUPPLIER_EMAIL_3`, `EMAIL_MODE=resend`, `RESEND_API_KEY`, `RESEND_INBOX_ID`, `SHOPIFY_STORE_DOMAIN`, and `SHOPIFY_ADMIN_ACCESS_TOKEN`), then run `npm run deploy`. (Remove `src/trigger/demo.ts` if you do not want demo tasks deployed in production.)

Licensed under [Apache 2.0](./LICENSE).
