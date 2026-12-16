# Stripe trial closer agent

Patchwren is a demo changelog app with a 7-day free trial. Three days before a trial ends, Stripe sends a webhook that starts an AI agent on Trigger.dev. The agent looks at what the customer actually did in Patchwren, emails them a short walkthrough of a feature they haven't tried, and keeps the email conversation going until they pay or say no.

It's the example project for a Trigger.dev post on building a trial closer agent with Stripe webhooks.

## Branches

| Branch    | What's in it                                                                                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `starter` | The project without the agent: Patchwren's product and usage data, the Stripe and Resend clients, the reply-address helpers and the trial scripts. The Trigger.dev guide starts here. |
| `main`    | The finished project, with the Trigger.dev webhooks and the trial closer agent.                                                                                                       |

## How it works

1. A test customer starts a 7-day trial with a test card, on a Stripe [test clock](https://docs.stripe.com/billing/testing/test-clocks) so you can move time forward.
2. On day 4, Stripe sends `customer.subscription.trial_will_end`. A [`chat.event`](https://trigger.dev/docs/webhooks/session-routing) routes it to the agent's session for that customer, keyed on the Stripe customer ID ([`src/trigger/trial-closer.ts`](src/trigger/trial-closer.ts)).
3. The agent reads the customer's usage ([`src/patchwren/usage.ts`](src/patchwren/usage.ts)) and their subscription, picks one or two features that fit, and emails them with Resend. The Stripe customer's `workspace_id` metadata links them to their usage, which Stripe can't see.
4. The customer replies. Resend receives the reply and sends `email.received` to a webhook task ([`src/trigger/email-replies.ts`](src/trigger/email-replies.ts)), which checks the sender and hands the reply to the same session. The agent answers in the same thread.
5. If they say no, the agent cancels the subscription at the end of the trial and says goodbye. If the trial ends and Stripe sends `invoice.paid`, it sends a short thank-you. Either way, the conversation closes.

Between emails, the session suspends and uses no compute, however long the customer takes to reply.

## Quickstart

You need Node.js 26 (see [`.nvmrc`](.nvmrc)), pnpm, and free accounts with [Trigger.dev](https://trigger.dev), a [Stripe sandbox](https://docs.stripe.com/sandboxes), [Resend](https://resend.com) and [Google AI Studio](https://aistudio.google.com) (for a Gemini API key). No domain of your own is needed: Resend sends from `onboarding@resend.dev` to the email address on your Resend account, which plays the test customer, and receives replies at your account's `.resend.app` address.

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Copy the environment file and fill it in (see the table below):

   ```bash
   cp .env.example .env
   ```

3. In [`trigger.config.ts`](trigger.config.ts), replace the `project` value with your own Trigger.dev project ref. It starts with `proj_` and is in your project's settings.

4. Start the Trigger.dev dev server, and keep it running for the whole trial: in dev, the agent's session lives in that process.

   ```bash
   pnpm dev
   ```

5. Connect Stripe to the webhook:
   1. In the Trigger.dev dashboard, open **Webhooks**, select the `stripe` endpoint and copy its webhook URL.
   2. In the Stripe Dashboard, in your sandbox, open the **Webhooks** tab in Workbench and choose **Create an event destination**. Choose the **Snapshot** payload format, select `customer.subscription.trial_will_end` and `invoice.paid`, choose **Webhook endpoint** and paste the URL.
   3. On the destination's page, choose **Reveal secret**, copy the signing secret (it starts with `whsec_`) and paste it into **Set signing secret** on the Trigger.dev endpoint.

6. Connect Resend to the webhook:
   1. In the Trigger.dev dashboard, copy the `resend` endpoint's webhook URL.
   2. In the Resend dashboard, open **Webhooks**, add an endpoint with that URL and the `email.received` event.
   3. Copy the webhook's signing secret and paste it into **Set signing secret** on the Trigger.dev endpoint.

7. Start a trial, then move the clock to day 4:

   ```bash
   pnpm start-trial
   pnpm advance-clock 4
   ```

   The agent's email arrives at your Resend account's address. Reply to it.

8. To see the trial convert, move the clock past the end of the trial. The card is charged and the agent sends a thank-you:

   ```bash
   pnpm advance-clock 8
   ```

   Or reply that you don't want Patchwren, and the agent cancels the subscription at the end of the trial.

Each `pnpm start-trial` starts a new trial with a new test customer and test clock. Every trial's first email has the same subject, so your inbox may group them into one thread: reply to the newest message. A reply to a trial that has already ended is logged and ignored.

## Environment variables

| Variable                       | Where to find it                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`            | Stripe Dashboard, in your sandbox → **Developers** → **API keys**. A `sk_test_` key; the scripts refuse a live key. |
| `TEST_CUSTOMER_EMAIL`          | The email address on your Resend account. Without a domain of your own, Resend sends only to that address.          |
| `RESEND_API_KEY`               | Resend → **API keys**, with full access so the agent can read received emails                                       |
| `RESEND_FROM`                  | Optional. Defaults to `Patchwren <onboarding@resend.dev>`. Change it once you've verified a domain in Resend.       |
| `RESEND_REPLY_TO`              | Any address at your receiving domain: Resend → **Emails** → **Receiving**, e.g. `trials@<id>.resend.app`            |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Google AI Studio → **Get API key**                                                                                  |
| `GEMINI_MODEL`                 | Optional. Defaults to `gemini-3.8-flash`.                                                                           |

## How it's built

- **Trigger.dev** for both webhooks and the agent. A `chat.agent` keeps one durable session per Stripe customer, so the trial warning, every email reply and the payment land in the same conversation.
- **AI SDK** with **Gemini**. Every model and tool call shows as a span in the Trigger.dev run trace.
- **One template per email.** The system prompt gives the first email, a reply, the goodbye and the thank-you each a fixed template, and the model only fills in the slots. When the features list doesn't answer a customer's question, the agent says it doesn't know instead of guessing.
- **Stripe** for the trial, the test clock and the payment. It runs in a sandbox with a test card, so no money moves.
- **Resend** sends the agent's emails and receives the customer's replies. The reply-to address carries the Stripe customer ID (`trials+cus_...@<id>.resend.app`), which is how a reply finds its conversation.
- **Patchwren's usage** is a seeded file. In your own product, this is your database or analytics.

## Scripts

| Script                     | What it does                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------- |
| `pnpm dev`                 | Starts the Trigger.dev dev server                                                      |
| `pnpm run deploy`          | Deploys the tasks to Trigger.dev                                                       |
| `pnpm start-trial`         | Creates a test customer and a 7-day trial on a new Stripe test clock, in your sandbox  |
| `pnpm advance-clock <day>` | Moves the latest test clock to that day of the trial: 4 for the warning, 8 for payment |
| `pnpm typecheck`           | Type-checks the project                                                                |
| `pnpm test`                | Runs the tests for routing replies                                                     |

## Tested with

Node.js 26.14, pnpm 11.1.1, `@trigger.dev/sdk` 4.9.3, `ai` 7.1.1, `@ai-sdk/google` 4.0.133 with `gemini-3.8-flash`, `resend` 6.42.0 and `stripe` 23.2.0. Last run end to end on 2026-12-06, in the Trigger.dev dev environment: the first email, a reply, the payment and a cancellation.

## License

Apache 2.0
