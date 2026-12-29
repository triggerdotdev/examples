# Feishu digest

A scheduled Trigger.dev task that collects the top Hacker News stories and posts a summary card to a Feishu group bot. Every webhook request is signed with the bot's timestamp and secret. The example needs only a Feishu group bot and a Trigger.dev project; no API keys.

## How it works

- `daily-feishu-digest` runs every day at 09:00 Asia/Shanghai. It fetches the front page through the public Hacker News Algolia API, builds an interactive Feishu card and POSTs it to the group bot webhook.
- `send-feishu-digest` runs the same path on demand with `limit` (1–20) and `dryRun` inputs. Preview mode returns the card without calling Feishu.
- The webhook payload includes `timestamp` and `sign` computed the way [Feishu custom bot signature verification](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot?lang=en-US) expects: HMAC-SHA256 over an empty message with `timestamp + "\n" + secret` as the key, then Base64.

## Run locally

Use Node.js 24.17 or newer. From this folder:

```sh
npm install
npm run check
```

`check` runs `tsc --noEmit` and the tests. The tests start a local HTTP listener as a stand-in for the Feishu webhook, verify the computed signature independently and cover the signed request, preview mode and Feishu error responses. No accounts are needed.

## Connect a Feishu group bot in DEV

Create a Trigger.dev project and a Feishu group with a custom group bot ([Feishu custom bot guide](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot?lang=en-US)). Then:

```sh
cp .env.example .env
npm exec -- trigger login
```

Fill in `.env`:

| Variable | Value |
| --- | --- |
| `TRIGGER_PROJECT_REF` | Your Trigger.dev project reference, starting with `proj_` |
| `FEISHU_WEBHOOK_URL` | The custom bot webhook URL: `https://open.feishu.cn/open-apis/bot/v2/hook/...` |
| `FEISHU_WEBHOOK_SECRET` | The signing secret from the bot's signature verification settings |
| `FEISHU_DIGEST_LIMIT` | Optional number of stories per digest, 1–20. The default is 5. |

In the Feishu group, open the bot settings, add a webhook and enable signature verification. Copy the secret into `FEISHU_WEBHOOK_SECRET`. The timestamp is generated when the task sends the request; Feishu rejects signatures older than one hour.

Start the Trigger.dev worker:

```sh
npm run dev
```

Open the `send-feishu-digest` task in the Trigger.dev dashboard and run it with `{"limit": 3, "dryRun": true}` first. The returned card shows the summary that would be posted. Run it again with `dryRun: false` to post the card to the group. The run metadata records `status`, `date`, `storyCount` and `topStory`.

The scheduled task `daily-feishu-digest` runs at 09:00 Shanghai time once deployed. Trigger.dev attaches the schedule to the deployed worker; you can also adjust the timezone or cron expression in [src/trigger/feishu-digest.ts](src/trigger/feishu-digest.ts).

## Files

- [src/trigger/feishu-digest.ts](src/trigger/feishu-digest.ts) — scheduled task and on-demand task
- [src/lib/digest.ts](src/lib/digest.ts) — front page fetch, summary and digest orchestration
- [src/lib/feishu.ts](src/lib/feishu.ts) — webhook signature, card builder and response handling
- [test/feishu.test.ts](test/feishu.test.ts) — signature, digest and webhook tests
