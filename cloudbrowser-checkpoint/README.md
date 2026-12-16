# Check a browser checkpoint from two Trigger.dev runs

A retried Trigger.dev task starts `run()` again. If the task controls a remote browser, the browser profile has its own lifecycle. This example writes a synthetic `localStorage` marker in one task run and looks for it from a new tab and connection in another. It uses `playwright-core` to control a disposable Cloudbrowser Chrome without a local Chromium installation. [Cloudbrowser connection guide](https://cloudbrowser.tv/docs/connections)

The test loads a reserved `.example` URL with Playwright request interception. It sends no request to a real website. A repeat `write` stores the same value for the same checkpoint, so a task retry leaves the same state. A `verify` returning `present: false` means the caller should stop and decide how to recover before any dependent action.

## Run the example

1. Use Node.js 22 or later and run `npm ci`. Put your Trigger.dev project reference in `trigger.config.ts`.
2. Install and sign in to the Cloudbrowser CLI, then create a test browser with website networking blocked. [CLI reference](https://cloudbrowser.tv/docs/cli)

   ```sh
   cloudbrowser create --name trigger-checkpoint-example --network-mode block-all
   ```

3. Use the browser's Settings in the Cloudbrowser console to create a CDP link. Store the full WSS value as `CLOUDBROWSER_CDP_URL` in the Trigger.dev development environment. The link controls the browser. Keep it out of task payloads, source files, and logs.
4. Run `npm run dev`. From your Trigger.dev Test page, run `cloudbrowser-checkpoint` twice with these payloads in order.

   ```json
   { "operation": "write", "checkpoint": "editorial-demo-01" }
   ```

   ```json
   { "operation": "verify", "checkpoint": "editorial-demo-01" }
   ```

   Both runs return `present: true`. Run `verify` with a new checkpoint and expect `present: false`.
5. To test the profile across a browser restart, pause and explicitly resume the test browser with the CLI, then rerun the original `verify` without changing the grant. Try this only after the write run has finished. The verification uses a fresh tab. It makes no claim about an unsent form, an existing document's JavaScript variables, or a real website's login session. [Cloudbrowser pause and resume](https://cloudbrowser.tv/blog/pause-resume)
6. Delete the disposable browser with `cloudbrowser delete <browser-id> --yes` when you're finished.

The worker closes its fixture tab and detaches its CDP client. Browser lifecycle operations stay explicit. [Trigger.dev retry and idempotency rules](https://trigger.dev/ai-agent-failure-recovery)
