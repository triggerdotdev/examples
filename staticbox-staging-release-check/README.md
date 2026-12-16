# StaticBox staging release check

A Trigger.dev task that opens a preview deployment in hosted Chrome and checks the visible release marker before promotion. The task returns the page’s HTTP status and fails if the final hostname changes, the page returns an unsuccessful status, or the marker is missing.

## Run the sample

1. Use Node.js 22.18 or newer. Create a project and authenticate the development CLI with the [Trigger.dev quickstart](https://trigger.dev/docs/quick-start).
2. Open the [StaticBox staging guide](https://staticbox.co/staging?ref=trigger_example). Choose **Open pipeline setup** and create a key for the project’s browser box.
3. Run `npm ci` and replace `proj_replace_me` in `trigger.config.ts` with your project reference. Copy `.env.example` to `.env` and enter `STATICBOX_API_KEY`. Keep the sample hostname `staticbox.co` for the first run.
4. Start the worker in this directory with your Trigger.dev CLI’s `dev` command.
5. In the Trigger.dev dashboard, open **Tasks**, select `staticbox-staging-release-check` and run this test payload.

```json
{
  "url": "https://staticbox.co/staging/demo",
  "marker": "Page loaded."
}
```

The task returns `{"httpStatus":200}`. Change the marker to a string the page does not display to see the promotion gate fail.

## Connect a preview deployment

Set `STATICBOX_STAGING_HOST` to the exact hostname you operate and add `STATICBOX_API_KEY` to the environment where the task will run. Use a dedicated box for staging checks. The queue runs one check at a time so checks for the same box cannot replace each other’s page.

Trigger the task after the preview deployment reports success. Pass its HTTPS URL and the case-sensitive release text it should display, such as its build identifier. If calling from another Trigger.dev task, wait for the result with `triggerAndWait(...).unwrap()` before promoting the release. A network error or temporary StaticBox error can retry once. A missing marker, invalid hostname, rejected key or ended trial fails immediately.

## Test locally

Run `npm run typecheck` and `npm test`. The tests use a local HTTP response fixture and require no credentials.
