# Verify a saved CSV export

Your app saved a Primitive run ID, but the tab closed before the export finished.
Two attempts can each leave an `export.csv`. Picking the first file can hand
someone a partial report.

[This task](src/trigger/verify-export.ts) checks the saved run up to five times
with [`wait.for`](https://trigger.dev/docs/wait-for) between checks. On success
it downloads only the file named by `output.artifactId`. The SDK verifies the
bytes against the size and SHA-256 your app expected. The task returns a
small result and never submits an export or sends a file.

## Try it without an account

From this directory with Node.js 24.24.0, run

```sh
npm install
npm test
```

After installation the tests run offline. They use the Primitive SDK with
fake HTTP responses and skip the 30-second waits. Follow the [retry test](test/check.test.ts)
to see two files, a lost result and the same receipt checked again. Changing
the project during a wait or changing one byte stops verification.

## Check an existing development run

Only use this step if you already have a Trigger.dev project and permission
to read a saved [synthetic csv-export](https://github.com/primitivesystemsdev/examples/blob/e1844525ab1d95c37f913d89815fe48ed595632a/examples/first-export/jobs/csv-export.ts)
from a Primitive development project. The 200-row trial has a different format.

1. Set `project` in [trigger.config.ts](trigger.config.ts) to your Trigger.dev project ref.
2. Supply `JOBS_API_KEY` in the dev process environment with **only** Primitive's
   `read` scope. Keep it out of the payload and repository.
3. Run `npm run dev` and sign in to Trigger.dev if prompted. In the development
   dashboard, test `verify-saved-csv`. This contacts both services and uses a Trigger.dev run.

Replace the four IDs with values from your trusted receipt. The size and digest
below are for the 100,000 synthetic rows for November 2026. For a different
month, use an independently calculated size and digest from your original
snapshot. Never copy them from the file you're checking.

```json
{
  "runId": "run_...",
  "versionId": "ver_...",
  "workspaceId": "ws_...",
  "projectId": "prj_...",
  "bytes": 2377880,
  "sha256": "0521686ea4ff8ff6890666933705c377ba11b5cbc4a9bc39f91a015d6b43b10e"
}
```

Expect `{"status":"verified","bytes":2377880}`. If still pending after four
waits, check the same receipt later. On an error, inspect the original run.
A replay repeats reads, including the download if ready.

This example accepts expected sizes up to 4 MiB and keeps the CSV in memory.
Only a trusted server should supply receipts. Check ownership before triggering
the task and again before any later delivery. Verification grants no access.
