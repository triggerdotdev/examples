# Agent guide

This file is for coding agents that work in this repo. For what the app does, where the code is and how to set it up, read `README.md`.

## Stack

- Next.js 16 with the App Router and `cacheComponents` on. This version has breaking changes. Before you change Next.js code, read the matching guide in `node_modules/next/dist/docs/`.
- Trigger.dev v4 (`@trigger.dev/sdk`) for the webhook endpoint and the tasks.
- Vapi for the voice call, Claude through the AI SDK for the claim checks, Resend for email and zod for the schemas.

## Commands

| Command | What it does | Needs |
| --- | --- | --- |
| `npm run typecheck` | Type-checks the whole repo | nothing |
| `npm test` | Runs the unit tests in `tests/` | nothing |
| `npm run build` | Builds the Next.js app | nothing |
| `npm run dev` | Starts the pages on `http://localhost:3000` | `.env` |
| `npm run trigger:dev` | Runs the tasks on the Trigger.dev dev environment | `.env` and a Trigger.dev login |

Run `typecheck`, `test` and `build` before you commit.

## Rules

- Never read, print or commit `.env` or `.env.prod`. `.env.example` lists every variable.
- Do not run `npm run deploy`, `npm run setup:vapi` or `scripts/push-prod-env.ts` unless the user asks. They change the deployed tasks, the Vapi assistant or the prod env vars.
- Keep these names stable, because the tutorial for this repo quotes them: the task ids `vapi-end-of-call`, `screen-candidate` and `check-claim`, the webhook endpoint id `vapi`, the env var names and the npm script names.
- The model reaches GitHub only through `makeRepoAccess` in `src/lib/github.ts`. It refuses any repo that is not in the candidate's public list. Keep that boundary.
- The code checks in `src/lib/verdict.ts` can only lower the verdict that the model gives, never raise it.
- Unit tests stub `fetch`. They must not call GitHub or any other service.
