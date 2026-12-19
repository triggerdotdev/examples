# Generate an image or video in a Trigger.dev task

Use a ten-second durable wait between receipt checks. The worker quotes the prompt, pins the model chosen by Auto, checks the balance and submits a single job using the run ID for idempotency. The run returns the temporary output URL, model, receipt ID, sandbox flag and USD cost.

1. With Node 24, run `npm ci` here. Run `npm test` and `npm run typecheck` without any keys.
2. Create a Trigger.dev project. Set `TRIGGER_PROJECT_REF` in your shell. Set `PIXELROUTER_API_KEY` in the worker environment to a funded [sandbox key](https://pixelrouter.ai/dashboard?tab=keys). Keep credentials out of task inputs.
3. Run `npm run dev`, select **pixelrouter-media** in the dashboard and test this payload.

```json
{"type":"image","prompt":"A paper boat at dawn","aspect_ratio":"16:9"}
```

Change type to `video` for a clip. Sandbox uses a simulated balance and returns saved samples. In live mode you can also set `duration` in seconds. A specific `model` such as `google/nano-banana-3` bypasses Auto.

Live generation requires both a live key and `PIXELROUTER_ALLOW_LIVE=true`. Prompts go to Pixel Router and its selected provider. Set `PIXELROUTER_MAX_USD` to cap each run (default 2). Limit access to task inputs and outputs because they contain the prompt and temporary download link. The task polls for 15 minutes. A timeout can leave a paid job running. Automatic retries are off. Check activity before triggering another run.
