# Stripe trial closer agent (starter)

Patchwren is a demo changelog app with a 7-day free trial. This branch is the project **before** the AI agent: you can start a trial on a Stripe test clock and move it forward, but nothing writes to the customer yet. The Trigger.dev guide builds that agent on top of this branch.

## Branches

| Branch    | What's in it                                                                                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `starter` | The project without the agent: Patchwren's product and usage data, the Stripe and Resend clients, the reply-address helpers and the trial scripts. Start the guide here. |
| `main`    | The finished project, with the Trigger.dev webhooks and the trial closer agent.                                                                                          |

## What's here

- **Patchwren's product** ([`src/patchwren/product.ts`](src/patchwren/product.ts)): the Team plan, the trial length, the sender, and six features, each with what it does and how to start it.
- **A trial customer's usage** ([`src/patchwren/usage.ts`](src/patchwren/usage.ts)): what a seeded workspace did in its trial, why it signed up, and which features it hasn't tried. In your own product, this is your database or analytics.
- **Ready-made helpers the agent will use:**
  - [`src/lib/clients.ts`](src/lib/clients.ts): the Stripe and Resend clients.
  - [`src/lib/email-address.ts`](src/lib/email-address.ts): puts the Stripe customer ID in a reply-to address, reads it back out of a reply, and cuts the quoted email from the reply's text. Its tests are in [`src/lib/email-address.test.ts`](src/lib/email-address.test.ts).
- **Trial scripts** in [`scripts/`](scripts/): `start-trial` creates a test customer on a 7-day trial on a new Stripe test clock, and `advance-clock` moves that clock forward.

## What the guide adds

1. Trigger.dev and the AI SDK in the project.
2. Trigger.dev webhooks that Stripe and Resend call.
3. The trial closer agent: one session per Stripe customer, which reads the customer's usage and emails them before the trial ends.
4. A task that hands each email reply to that customer's session.

## Quickstart

You need Node.js 26 (see [`.nvmrc`](.nvmrc)), pnpm, a [Stripe sandbox](https://docs.stripe.com/sandboxes) and a [Resend](https://resend.com) account.

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Copy the environment file and fill in the Stripe and Resend values (see the table below):

   ```bash
   cp .env.example .env
   ```

3. Start a trial. The new customer shows up in your sandbox's Stripe Dashboard, trialing the Team plan:

   ```bash
   pnpm start-trial
   ```

## Environment variables

| Variable                       | Where to find it                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`            | Stripe Dashboard, in your sandbox → **Developers** → **API keys**. A `sk_test_` key; the scripts refuse a live key.          |
| `TEST_CUSTOMER_EMAIL`          | The email address on your Resend account. Without a domain of your own, Resend sends only to that address.                   |
| `RESEND_API_KEY`               | Resend → **API keys**, with full access so the agent can read received emails                                                |
| `RESEND_FROM`                  | Optional. Defaults to `Patchwren <onboarding@resend.dev>`. Change it once you've verified a domain in Resend.                |
| `RESEND_REPLY_TO`              | Added in the guide. Any address at your receiving domain: Resend → **Emails** → **Receiving**, e.g. `trials@<id>.resend.app` |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Added in the guide. Google AI Studio → **Get API key**                                                                       |
| `GEMINI_MODEL`                 | Optional, added in the guide. Defaults to `gemini-3.8-flash`.                                                                |

## Scripts

| Script                     | What it does                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------- |
| `pnpm start-trial`         | Creates a test customer and a 7-day trial on a new Stripe test clock, in your sandbox |
| `pnpm advance-clock <day>` | Moves the latest test clock to that day of the trial                                  |
| `pnpm typecheck`           | Type-checks the project                                                               |
| `pnpm test`                | Runs the tests for routing replies                                                    |

## License

Apache 2.0
