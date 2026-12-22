# TinyFish Web Agent with Trigger.dev

Run a web agent on sites that need clicking, typing and paging, and get structured JSON back, from a Trigger.dev task that uses no compute while the agent works.

- **[Trigger.dev](https://trigger.dev)** runs the task, schedules it, and pauses it on a [waitpoint token](https://trigger.dev/docs/wait-for-token) until the agent is done.
- **[TinyFish Web Agent](https://docs.tinyfish.ai)** takes a goal and a URL, drives its own cloud browser through the site, and returns JSON that matches the schema you pass. No browser or Playwright in your deploy.

## How it works

1. `tinyfish-web-agent` creates a waitpoint token and queues a TinyFish run with the token's URL as `webhook_url`.
2. The task waits on the token. Trigger.dev checkpoints the run, so the wait costs no compute and doesn't count toward `maxDuration`.
3. When the agent finishes, TinyFish POSTs the run to the token URL, which resumes the task.
4. The task confirms the outcome with `runs.get` (the callback URL is a bearer secret, so the API is the source of truth) and returns the result. If the run doesn't finish within 15 minutes, the task cancels it.
5. A run that fails or is cancelled is retried once (`retry.maxAttempts: 2`). The task never retries when a run may already be queued: the queue request is sent once (`maxRetries: 0`, since `run-async` has no idempotency key), and an error other than a rate limit, a failed read of a finished run, or a callback that arrives while the run is still going, ends the task.
6. `bruins-best-season` is a daily scheduled task built on it. It searches a public scraping sandbox through its search form, pages through the results, and returns the season with the most wins.

## Project layout

```
src/trigger/
  web-agent.ts   the reusable tinyfish-web-agent task and the bruins-best-season schedule
```

## Setup

You need a Trigger.dev account and a TinyFish API key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys).

```bash
npm install
cp .env.example .env   # add TINYFISH_API_KEY
```

Set your project ref in `trigger.config.ts`, then:

```bash
npm run dev
```

In the Trigger.dev dashboard, open **Test**, pick `bruins-best-season`, and run it. Or trigger `tinyfish-web-agent` with your own site:

```json
{
  "url": "https://www.scrapethissite.com/pages/forms/",
  "goal": "Search for \"Boston Bruins\" and return the season with the most wins.",
  "outputSchema": {
    "type": "object",
    "properties": {
      "status": { "type": "string", "enum": ["found", "not_found"] },
      "year": { "type": "integer" },
      "wins": { "type": "integer" }
    },
    "required": ["status"]
  }
}
```

To deploy, add `TINYFISH_API_KEY` on your environment's Environment variables page and run `npm run deploy`. `bruins-best-season` then runs every day and starts a TinyFish run on your account each time, so remove it if you only want the reusable task.

## Things to know

- A `COMPLETED` run means the agent finished, not that it met the goal. Put a `status` field in `outputSchema` and check it, as `bruins-best-season` does.
- `outputSchema` supports `type`, `properties`, `required`, `items`, `enum` and a few other JSON Schema keywords. `description` is rejected.
- TinyFish runs the browser, so there is nothing to add to `build.external`.

## Learn more

- [Waitpoint tokens](https://trigger.dev/docs/wait-for-token)
- [Scheduled tasks](https://trigger.dev/docs/tasks/scheduled)
- [TinyFish webhooks](https://docs.tinyfish.ai/webhooks)
