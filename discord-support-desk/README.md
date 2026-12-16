# Discord Support Desk

Discord’s signed `APPLICATION_AUTHORIZED` webhook starts support onboarding in Trigger.dev when a team installs the app. The task registers `/ask` in the server and posts a starter guide in the configured channel. Members can use the command to get a cited reply about Relay Finch, a fictional developer tool with its own [product docs](docs/product/).

## Run locally

Use Node.js 24.17 or newer and npm 11. If you manage Node with nvm, run `nvm use` to select the version in `.nvmrc`. From the repository root, run the checks and fixture demo.

```sh
npm ci
npm run check
npm run demo
```

`check` runs type checks and tests. `demo` feeds a sample Discord install payload into the same TypeScript logic used by the Trigger.dev task. It prints a JSON receipt with `source: local-fixture` and `status: ready`. This path needs no service accounts or API keys.

## Connect the Discord webhook in DEV

Use a Trigger.dev project, a dedicated Discord app with **Guild Install** enabled, and a Discord test server where you can install it. Enable Discord’s **Developer Mode** to copy the server and channel IDs. [Trigger.dev manual setup](https://trigger.dev/docs/manual-setup), [Discord app setup](https://docs.discord.com/developers/quick-start/getting-started), [Finding Discord IDs](https://support.discord.com/hc/en-us/articles/206346498-Where-can-I-find-my-User-Server-Message-ID)

```sh
cp .env.example .env
npm exec -- trigger login
```

Fill in `.env` locally before starting the worker.

| Variable | Value |
| --- | --- |
| `TRIGGER_PROJECT_REF` | Your Trigger.dev project reference, starting with `proj_` |
| `DISCORD_APPLICATION_ID` | Application ID from your app’s **General Information** page |
| `DISCORD_GUILD_ID` | Discord test server ID |
| `DISCORD_SUPPORT_CHANNEL_ID` | Discord channel ID selected for support |
| `DISCORD_BOT_TOKEN` | Token from the Discord app’s **Bot** page |
| `GITHUB_OWNER`, `GITHUB_REPO`, and `GITHUB_TOKEN` | Optional dedicated issue repository and token with Issues read permission. Enables the open-issue section of the starter guide. |

```sh
npm run trigger:dev
```

1. In the Discord app’s **General Information**, copy its public key. Open **Webhooks** in the Trigger.dev project’s DEV environment, select `discord-install`, and choose **Set public key**.
2. Copy the Trigger.dev webhook URL. On the Discord app’s **Webhooks** page, save it as the **Endpoint URL**. Discord sends a signed PING as part of URL validation. Trigger.dev verifies the signature and returns an empty HTTP `204`.
3. Enable events and select `APPLICATION_AUTHORIZED`. Install the app with the `bot` and `applications.commands` scopes. The bot needs **View Channel**, **Send Messages**, and **Embed Links** in the configured channel. If you need to grant access after the bot joins a private channel, grant it and replay the install delivery from Trigger.dev. [Discord app setup](https://docs.discord.com/developers/quick-start/getting-started), [Discord permissions](https://docs.discord.com/developers/topics/permissions#bitwise-permission-flags)
4. Open **Deliveries** for `discord-install` and follow the link to the `support-onboarding` run. In **Metadata**, `onboarding.status: onboarded` confirms that Discord returned a command ID and a message ID. In the configured channel, look for **Relay Finch support is ready**, with the guide references and up to three open issue links when GitHub is configured. [Trigger.dev Discord provider](https://trigger.dev/docs/webhooks/providers/discord), [Discord Webhook Events](https://docs.discord.com/developers/events/webhook-events), [Trigger.dev deliveries](https://trigger.dev/docs/webhooks/deliveries)

The Discord public key is configured on the hosted endpoint in Trigger.dev. Keep `.env` local. If the URL fails validation, check the public key, the DEV endpoint URL and the Discord app’s **Webhooks** settings. A completed run with `status: ignored` means the handler rejected the event. Read `reason` in the receipt to see which check failed.

Replaying a completed install returns `already-onboarded` and the original Discord IDs. Keep the local `.relay-finch/onboarding.sqlite` file across worker restarts. If a post loses its response, the worker can retry with the same Discord nonce for one minute. A later replay with an unconfirmed post fails and asks you to check the channel. [Trigger.dev replay](https://trigger.dev/docs/webhooks/deliveries#replay), [Discord Create Message](https://docs.discord.com/developers/resources/message#create-message)

## Answer a question with `/ask`

Leave the app’s **Interactions Endpoint URL** blank so Discord sends slash commands over the Gateway. The app’s **Webhooks** URL handles install events. [Discord Interactions](https://docs.discord.com/developers/interactions/receiving-and-responding)

Keep the DEV worker running. Open `discord-support` in Trigger.dev’s **Webhooks** tab, copy its URL and set a unique signing secret. Generate a random value locally with `openssl rand -hex 32` and enter the same value on the endpoint and in `.env`. Copy the bot token from the Discord developer portal directly into the local file. [Trigger.dev signing secrets](https://trigger.dev/docs/webhooks/signing-secrets)

| Variable | Value |
| --- | --- |
| `DISCORD_BOT_TOKEN` | Token from the Discord app’s **Bot** page |
| `SUPPORT_WEBHOOK_URL` | Hosted DEV URL of the `discord-support` endpoint |
| `SUPPORT_WEBHOOK_SECRET` | The same signing secret stored on that endpoint |

Restart the DEV worker after saving `.env` so it loads the bot token. In a second terminal, run:

```sh
npm run discord:dev
```

The bot registers `/ask` in the configured test server. In the support channel, select `/ask` and enter this in `question`:

> What happens when my receiver returns 429 with Retry-After: 15?

The bot acknowledges privately and forwards the question to `discord-support`, signing the exact JSON body with HMAC-SHA256. With the default `fixture` mode, follow the event from **Deliveries** to the `support-question` run. It posts a fixed answer citing the [retry guide](docs/product/retries.md) and records the Discord message ID under `support` in run metadata. Try an unrelated question to see the follow-up response. Fixture mode needs no model key. [Trigger.dev custom webhook providers](https://trigger.dev/docs/webhooks/custom-providers)

The reply handlers ignore interactions more than two minutes old. Trigger.dev uses the interaction ID for delivery deduplication, and Discord checks that same ID as a message nonce for recent duplicate posts. Use a fresh `/ask` to test again after the interaction expires. [Discord Create Message](https://docs.discord.com/developers/resources/message#create-message)

## Enable model replies

Model mode uses Vercel AI Gateway. Use an active key and a tool-capable model covered by your free allowance or approved budget. Check your account’s available allowance before making a live request. [AI Gateway setup](https://vercel.com/docs/ai-gateway/getting-started)

| Variable | Value |
| --- | --- |
| `RELAY_FINCH_REPLY_MODE` | Set to `model` to enable the agent. The default is `fixture`. |
| `AI_GATEWAY_API_KEY` | AI Gateway key for model mode. Keep it in `.env`. |
| `RELAY_FINCH_MODEL` | AI Gateway model ID. The default is `google/gemini-3.1-flash-lite`. |

Restart both `npm run trigger:dev` and `npm run discord:dev`. The same signed endpoint routes model events through `chat.channels.custom` to `relay-finch-support`. The agent requires `readRelayFinchDocs` on the first model step and requests disabled reasoning to leave room for the tool call and answer. It checks source IDs against the guide catalog and asks for clarification when the model gives no valid citation. [Trigger.dev chat agents](https://trigger.dev/docs/ai-chat/overview) · [AI SDK reasoning settings](https://ai-sdk.dev/docs/ai-sdk-core/reasoning)

Use a fresh `/ask` with the sample retry question. Open the delivery’s agent run and look for the generation and `readRelayFinchDocs` tool call in its trace. Compare the cited guide with the reply in Discord. Set `RELAY_FINCH_REPLY_MODE=fixture` and restart both processes to return to the fixed answer. [Trigger.dev LLM observability](https://trigger.dev/docs/ai/observability)

### Continue a support conversation in a thread

Give the bot **Send Messages in Threads** for the support channel and create a thread there. For a private thread, also add the bot as a member. Use model-mode `/ask` inside the thread and wait for the answer before sending a follow-up. The bot signs both the parent channel ID and thread ID. Trigger.dev routes the two interactions to the same session by thread ID and posts both answers in the thread. Top-level `/ask` commands start their own sessions. Each interaction still uses its own ID for delivery and reply deduplication. [Discord thread permissions](https://docs.discord.com/developers/topics/permissions#inherited-permissions-threads) · [Trigger.dev session routing](https://trigger.dev/docs/webhooks/session-routing)

For a reproducible test, ask “My receiver returned 429 with Retry-After: 47. What does Relay Finch do?” Then ask “How many seconds did the previous header specify, and is the delivery ID reused?” In **Deliveries**, open the two `discord-support` events and compare their session IDs. The follow-up should use the 47 seconds from the earlier turn and cite the retry guide. Fixture replies can also post in threads and answer each question independently.

The agent can suspend after five idle seconds and completes each run after two turns. Later questions can still continue in the same session. When inspecting deliveries, use the session ID to follow the whole conversation and the run ID to inspect a specific execution. [Trigger.dev chat lifecycle](https://trigger.dev/docs/ai-chat/how-it-works)

## Review a bug report before filing it

Create a dedicated Discord reviewer role and assign it to the person testing the review. The role works with its default permissions. The bot verifies that the member holds the exact role when they click a review button. The same `discord-support` endpoint routes the signed `/report` to `discord-review` and delivers the signed button click to the run that is waiting for it. [Discord role setup](https://support.discord.com/hc/en-us/articles/206029707-Setting-Up-Permissions-FAQ) · [Trigger.dev webhook waiters](https://trigger.dev/docs/webhooks/waiters)

Allow **Embed Links** for the bot in the support channel so it can render review cards. The card shows the review status and the draft’s observed behavior, expected behavior, reproduction steps and sources. If Discord denies the embed, the bot falls back to a text message. [Discord permissions](https://docs.discord.com/developers/topics/permissions#bitwise-permission-flags)

| Variable | Value |
| --- | --- |
| `DISCORD_REVIEWER_ROLE_ID` | ID of the role allowed to approve or reject a review |
| `RELAY_FINCH_REVIEW_MODE` | `preview` to record decisions locally, or `github` to file approved issues |
| `RELAY_FINCH_REVIEW_DB` | SQLite file for the local DEV worker. Defaults to `.relay-finch/reviews.sqlite`. |
| `GITHUB_OWNER` and `GITHUB_REPO` | Owner and name of the dedicated GitHub test repository in `github` mode |
| `GITHUB_TOKEN` | Fine-grained token scoped to that test repository with Issues read and write permission |

Start in `preview` and restart the worker and bot after saving the configuration. Set `RELAY_FINCH_REPLY_MODE=model` to generate a draft using the docs tool, or leave it in `fixture` to test the waiter and Discord buttons with the original report text. In the support channel, run `/report` with this fictional report:

> Attempt 1 for delivery rf_delivery_demo returned HTTP 429 with Retry-After: 15. Attempt 2 returned HTTP 204. The receiver then saw another request labeled attempt 2 for the same delivery ID. I expected delivery to stop after the 204.

Open the `review.request` delivery and follow its `discord-review` run. In model mode, the draft separates observed behavior, documented behavior and reproduction steps. An incomplete report produces a clarifying question. When a draft is ready, the run registers a waiter before posting the review card. Inspect **Webhooks → discord-support → Waiters**, then approve or reject the draft in Discord. Open the new decision delivery and inspect its **Waiting runs** row. The original run resumes and updates the same Discord message. A click without the role is rejected in Discord, and the review expires after ten minutes. [Waiters and matching](https://trigger.dev/docs/webhooks/waiters) · [Delivery results](https://trigger.dev/docs/webhooks/deliveries#where-a-delivery-went)

To file an issue, configure the dedicated repository and token, set `RELAY_FINCH_REPLY_MODE=model` and `RELAY_FINCH_REVIEW_MODE=github`, restart both processes and submit a fresh fictional report. The agent checks recently updated repository issues for possible matches and includes a relevant link in the draft when it finds one. The reviewer decides whether to file. A successful approval saves the issue number and URL in SQLite and updates the Discord card with a clickable title and **View issue on GitHub** button. [GitHub Issues API](https://docs.github.com/en/rest/issues/issues#create-an-issue)

The worker records a single GitHub write attempt before sending it. If the write response is interrupted, it searches the repository for a stable marker on the issue. A review that says **Issue creation needs verification** requires checking the repository. Replaying the original report delivery can reconcile an existing marked issue without a second create request. Keep the same SQLite file across worker restarts and retries.

## Post a weekly Discord digest

The DEV worker records one topic per accepted `/ask` interaction, including questions asked in threads. SQLite keeps the topic, interaction ID, support channel and timestamp. The digest displays recognized topics asked at least twice, review drafts submitted in the selected window, reviews still awaiting a moderator or GitHub filing, and confirmed GitHub links. Open reviews may carry over from earlier weeks. For older records without a recorded filing time, the digest uses the report date.

`weekly-support-digest` uses a Monday 9 a.m. Nairobi schedule in DEV. Trigger.dev can spread execution across the following hour. The digest summarizes the previous Monday through Sunday in UTC. Keep the local worker running to receive the scheduled invocation. The bot needs **Embed Links** and **Send Messages** in the configured channel. [Trigger.dev scheduled tasks](https://trigger.dev/docs/tasks/scheduled)

To check a fixed window, keep `npm run trigger:dev` running and use the same CLI profile that started the worker. The end date is exclusive. Preview returns the counts and GitHub links in the run output.

```sh
npm exec -- trigger tasks trigger support-digest --wait \
  --payload '{"start":"2026-11-23","end":"2026-11-30"}'
```

Use `"publish":true` to post a completed window in the configured Discord channel. Any repeat for the same channel and dates returns the recorded message ID. Use preview to check newer counts. The digest uses SQLite and the Discord API, with no model call.

## Scope

Onboarding, reviews and the weekly digest use SQLite on the local DEV worker. Keep the same database path across restarts. The digest includes questions recorded after this feature is enabled.

The Trigger.dev CLI and SDK are pinned to `4.8.10` and the Vercel AI SDK to `7.0.183`. Licensed under [Apache 2.0](LICENSE).
