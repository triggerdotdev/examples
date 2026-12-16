# Voice screening agent with Vapi and Trigger.dev

This app runs a short voice screening call with a job candidate. Then it checks what the candidate said against their public GitHub. The hiring manager gets one email with a verdict for each claim, and approves or rejects the candidate on a decision page.

## How it works

1. The candidate opens the demo page, types their GitHub username and email, and talks to a Vapi voice assistant.
2. The assistant asks five fixed questions about projects, libraries and languages. The call ends by itself after 5 minutes.
3. Vapi sends the end-of-call report to a Trigger.dev webhook.
4. A Trigger.dev task lists the candidate's public GitHub repos and starts one child run per claim.
5. In each child run, Claude picks the repos and files to read. It gives a verdict: "Verified", "Partly verified" or "Can't verify from public GitHub".
6. The hiring manager gets a claim report email with a link to the decision page. The run waits up to 24 hours for a decision.
7. Approve emails the candidate a booking link. Reject emails the candidate feedback from the report and the typed reason. If nobody decides, the run ends and sends nothing.

## Where the code is

- `src/trigger/vapi.ts`: the webhook endpoint, and the `vapi-end-of-call` task that starts a screening
- `src/trigger/screen-candidate.ts`: the run for one call. It starts the claim checks, emails the report and waits for the decision.
- `src/trigger/check-claim.ts`: one claim check, where Claude reads the candidate's repos through three GitHub tools
- `src/lib/`: the call report parser, GitHub access, the verdict rules, the assistant's questions and the email templates
- `src/app/`: the demo page and the decision page (Next.js)
- `scripts/`: set up the Vapi assistant, and upload the task env vars to prod

## Keep the pages private

The demo page and the decision page run on your own machine. Do not put them on an open public URL: anyone who can open the demo page can spend your Vapi credit. To host them, see [Put the pages on Vercel](#put-the-pages-on-vercel).

## Prerequisites

- Node 26
- A Trigger.dev account
- A Vapi account. New accounts get $10 of free credit, and you don't need a card to start.
- An Anthropic API key
- A GitHub fine-grained token with "Public repositories (read-only)" access
- A Resend account with a verified domain. Without a verified domain, Resend only sends to your own address.

## Setup

1. Clone the repo and install:

   ```bash
   git clone https://github.com/bexgboost/vapi-screening-agent.git
   cd vapi-screening-agent
   npm install
   cp .env.example .env
   ```

2. Log in to Trigger.dev and start the dev worker. Put your project ref and a dev API key in `.env` first. Create the key on the dev environment's "API keys" page with "Waitpoints only" access. Skip the setup steps on a new project's page: this repo already has a `trigger.config.ts`.

   ```bash
   npx trigger.dev@4.9.7 login
   npm run trigger:dev
   ```

3. In the Trigger.dev dashboard, open the dev environment's Webhooks page and open the `vapi` endpoint. Copy the Webhook URL into `TRIGGER_WEBHOOK_URL`. Click "Generate secret" and paste the value into `VAPI_WEBHOOK_SECRET` right away: the dashboard shows it only once.
4. Fill in the other values in `.env`: the Vapi private and public keys, the Anthropic key, the GitHub token, the Resend key, `EMAIL_FROM`, `HIRING_MANAGER_EMAIL` and `BOOKING_URL`.
5. Create the Vapi credential, the structured output and the assistant:

   ```bash
   npm run setup:vapi
   ```

   On its first run, the script makes an HMAC webhook credential with these settings: `sha256`, the `x-vapi-signature` header, hex encoding, no timestamp, and the payload format `{body}`. Trigger.dev checks the signature over the raw body only, so the payload format must be `{body}`. The script prints `VAPI_CREDENTIAL_ID`, `VAPI_STRUCTURED_OUTPUT_ID` and `NEXT_PUBLIC_VAPI_ASSISTANT_ID`. Copy all three into `.env`. Run the script again: it now prints `Updated assistant ... to send reports to https://...`.
6. Start the app and open the demo page:

   ```bash
   npm run dev
   ```

   Then open `http://localhost:3000` in Chrome.

## Deploy

1. Deploy the tasks:

   ```bash
   npm run deploy
   ```

2. In the Trigger.dev dashboard, switch to the prod environment. Create an API key that can write environment variables and complete wait tokens. On the prod Webhooks page, copy the `vapi` endpoint URL.
3. Make `.env.prod` as a copy of `.env`. Set `TRIGGER_SECRET_KEY` and `TRIGGER_WEBHOOK_URL` to the prod values, delete the `VAPI_WEBHOOK_SECRET` line and clear the value of `VAPI_CREDENTIAL_ID`. The copy holds the dev ID, and the setup script makes a new credential only when the value is empty. Then generate the prod signing secret. The CLI saves it into `.env.prod` without printing it:

   ```bash
   npx trigger.dev@4.9.7 webhooks generate-secret vapi -e prod -p <your project ref> --to-env VAPI_WEBHOOK_SECRET --to-file .env.prod
   ```

4. Upload the task env vars to prod:

   ```bash
   node --env-file=.env.prod node_modules/tsx/dist/cli.mjs scripts/push-prod-env.ts
   ```

5. Point the assistant at prod. Because `VAPI_CREDENTIAL_ID` is empty, this also makes the prod credential. Copy the printed ID into `.env.prod`.

   ```bash
   node --env-file=.env.prod node_modules/tsx/dist/cli.mjs scripts/setup-vapi.ts
   ```

6. Run the app with the prod secret key:

   ```bash
   TRIGGER_SECRET_KEY=$(grep ^TRIGGER_SECRET_KEY= .env.prod | tail -1 | cut -d= -f2-) npm run dev
   ```

To go back to dev, run `npm run setup:vapi`.

## Put the pages on Vercel

This is optional. Do it after the deploy above, because it uses `.env.prod`. Keep Vercel Authentication on, so only people logged in to your Vercel team can open the pages. These steps were tested with Vercel CLI 54.12.2:

1. Keep the repo's `.vercelignore`. It stops `.env` and `.env.prod` from being uploaded.
2. Run `vercel link --yes`.
3. Add the three values the pages need to the production environment, using your prod Trigger.dev secret key:

   ```bash
   vercel env add NEXT_PUBLIC_VAPI_PUBLIC_KEY production --value <value> --yes
   vercel env add NEXT_PUBLIC_VAPI_ASSISTANT_ID production --value <value> --yes
   vercel env add TRIGGER_SECRET_KEY production --value <tr_prod_...> --yes
   ```

4. Deploy with `vercel deploy --prod --skip-domain --yes`. Without `--skip-domain`, the deploy gets the public `<project>.vercel.app` address, and in our test that address had no login wall.
5. In the Vercel dashboard, open the project's Settings, then Deployment Protection, and check that Vercel Authentication is on.
6. Open the URL that the deploy printed in a browser where you are not logged in to Vercel. You should see the Vercel login page.
7. Set `APP_URL` in `.env.prod` to that URL and upload it with `node --env-file=.env.prod node_modules/tsx/dist/cli.mjs scripts/push-prod-env.ts`. The report emails then link to the decision page on Vercel.

To remove it: `vercel remove <project> --yes`, then set `APP_URL` back to `http://localhost:3000` and upload it again.

## Tests

`npm test` runs the unit tests. They mock GitHub and need no keys.

## Limits

For a project claim, the code checks only that the cited repo is the candidate's own repo and not a fork. It does not check that the repo is the project the candidate named. That part depends on the model, so a note in the README of an unrelated repo could mislead it. The same is true for a language claim that names a project. The hiring manager should open the evidence link before a decision.
