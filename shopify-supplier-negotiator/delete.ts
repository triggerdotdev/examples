import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NotFoundError, configure, idempotencyKeys, runs, wait } from "@trigger.dev/sdk";
import { PRODUCTS } from "./src/lib/catalog";

const ACTIVE_TASKS = [
  "procurement-case",
  "negotiate-with-supplier",
  "evaluate-inventory",
  "ingest-inbound-email",
];

const IDEMPOTENT_TASKS = [
  "procurement-case",
  "evaluate-inventory",
  "ingest-inbound-email",
];

type CliOptions = {
  help: boolean;
  dryRun: boolean;
  noCancel: boolean;
  skus: string[];
  shop?: string;
  period: string;
};

function loadEnvLocal(filePath = resolve(process.cwd(), ".env.local")): void {
  let content: string;
  try {
    content = readFileSync(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    if (!key || process.env[key] !== undefined) continue;

    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function printHelp(): void {
  console.log(
    [
      "Usage: npx tsx delete.ts [options]",
      "   or: npm run reset -- [options]",
      "",
      "Cancels active/waiting procurement runs and resets Trigger.dev idempotency keys",
      "so you can re-run end-to-end tests immediately on the same SKU.",
      "",
      "Options:",
      "  --sku <sku>         SKU(s) for explicit procurement-case key reset (repeatable or comma-separated)",
      `                      Defaults to all catalog SKUs (${Object.keys(PRODUCTS).join(", ")})`,
      "  --shop <domain>     Shopify store domain for explicit procurement-case key reset",
      "                      Defaults to SHOPIFY_STORE_DOMAIN from env / .env.local",
      "  --period <duration> Lookback window for runs & waitpoint tokens (default: 24h)",
      "  --no-cancel         Skip canceling active/waiting runs; only reset idempotency keys",
      "  --dry-run           Show what would be canceled and reset without modifying anything",
      "  -h, --help          Show this help message",
      "",
      "Examples:",
      "  TRIGGER_SECRET_KEY=tr_prod_... npx tsx delete.ts",
      "  TRIGGER_SECRET_KEY=tr_prod_... npx tsx delete.ts --dry-run",
      "  TRIGGER_SECRET_KEY=tr_prod_... npx tsx delete.ts --sku ESP-GASKET-58 --shop mystore.myshopify.com",
      "  npm run reset -- --no-cancel --period 48h",
    ].join("\n")
  );
}

function requireArgValue(argv: string[], index: number, flag: string): string {
  const val = argv[index + 1];
  if (!val || val.startsWith("-")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return val;
}

function parseArgs(argv: string[]): CliOptions {
  const skus: string[] = [];
  let help = false;
  let dryRun = false;
  let noCancel = false;
  let shop: string | undefined;
  let period = "24h";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;

    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--no-cancel") {
      noCancel = true;
    } else if (arg === "--sku") {
      const raw = requireArgValue(argv, i, "--sku");
      i += 1;
      for (const part of raw.split(",")) {
        const trimmed = part.trim();
        if (trimmed) skus.push(trimmed);
      }
    } else if (arg.startsWith("--sku=")) {
      const raw = arg.slice("--sku=".length);
      for (const part of raw.split(",")) {
        const trimmed = part.trim();
        if (trimmed) skus.push(trimmed);
      }
    } else if (arg === "--shop") {
      shop = requireArgValue(argv, i, "--shop").trim();
      i += 1;
    } else if (arg.startsWith("--shop=")) {
      shop = arg.slice("--shop=".length).trim();
    } else if (arg === "--period") {
      period = requireArgValue(argv, i, "--period").trim();
      i += 1;
    } else if (arg.startsWith("--period=")) {
      period = arg.slice("--period=".length).trim();
    } else {
      throw new Error(`Unknown option: ${arg} (run with --help for usage)`);
    }
  }

  return {
    help,
    dryRun,
    noCancel,
    skus: skus.length > 0 ? [...new Set(skus)] : Object.keys(PRODUCTS),
    shop: shop || process.env.SHOPIFY_STORE_DOMAIN?.trim() || undefined,
    period,
  };
}

function inferEnvironment(secretKey: string): string {
  if (secretKey.startsWith("tr_prod_")) return "prod";
  if (secretKey.startsWith("tr_dev_")) return "dev";
  if (secretKey.startsWith("tr_stg_")) return "staging";
  if (secretKey.startsWith("tr_prev_")) return "preview";
  return "unknown";
}

function isNotFound(err: unknown): boolean {
  if (err instanceof NotFoundError) return true;
  if (typeof err === "object" && err !== null && "status" in err) {
    return (err as { status?: unknown }).status === 404;
  }
  return false;
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function main(): Promise<void> {
  loadEnvLocal();

  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const secretKey = process.env.TRIGGER_SECRET_KEY?.trim();
  if (!secretKey) {
    console.error(
      [
        "Error: TRIGGER_SECRET_KEY is not set.",
        "",
        "To run against Trigger.dev Production, copy your prod Secret Key (tr_prod_...) from",
        "Trigger.dev Dashboard -> Project -> API Keys, then either:",
        "  1. Pass it inline:  TRIGGER_SECRET_KEY=tr_prod_... npx tsx delete.ts",
        "  2. Or add TRIGGER_SECRET_KEY=tr_prod_... to .env.local and run: npm run reset",
      ].join("\n")
    );
    process.exitCode = 1;
    return;
  }

  const baseURL = process.env.TRIGGER_API_URL?.trim();
  configure({
    accessToken: secretKey,
    ...(baseURL ? { baseURL } : {}),
  });

  const envName = inferEnvironment(secretKey);
  console.log(
    `Target environment: ${envName} | lookback period: ${options.period}` +
      (options.dryRun ? " [DRY RUN]" : "")
  );

  let canceledCount = 0;
  let cancelSkippedCount = 0;

  if (!options.noCancel) {
    console.log("\n[1/4] Checking active/waiting runs...");
    for await (const run of runs.list({
      taskIdentifier: ACTIVE_TASKS,
      status: ["QUEUED", "DEQUEUED", "EXECUTING", "WAITING", "DELAYED"],
      period: options.period,
    })) {
      if (options.dryRun) {
        console.log(`  [dry-run] Would cancel ${run.id} (${run.taskIdentifier}, ${run.status})`);
        canceledCount += 1;
        continue;
      }

      try {
        await runs.cancel(run.id);
        console.log(`  Canceled ${run.id} (${run.taskIdentifier}, was ${run.status})`);
        canceledCount += 1;
      } catch (err) {
        console.log(`  Skipped ${run.id} (${run.taskIdentifier}): ${formatError(err)}`);
        cancelSkippedCount += 1;
      }
    }
    if (canceledCount === 0 && cancelSkippedCount === 0) {
      console.log("  No active/waiting runs found.");
    }
  } else {
    console.log("\n[1/4] Skipping run cancellation (--no-cancel).");
  }

  console.log("\n[2/4] Resetting idempotency keys from recent runs...");
  const seenPairs = new Map<string, { taskIdentifier: string; key: string }>();

  for await (const run of runs.list({
    taskIdentifier: IDEMPOTENT_TASKS,
    period: options.period,
  })) {
    if (!run.idempotencyKey) continue;
    const dedupeId = `${run.taskIdentifier}:${run.idempotencyKey}`;
    if (!seenPairs.has(dedupeId)) {
      seenPairs.set(dedupeId, {
        taskIdentifier: run.taskIdentifier,
        key: run.idempotencyKey,
      });
    }
  }

  let runKeysReset = 0;
  let runKeysAlreadyClear = 0;

  for (const { taskIdentifier, key } of seenPairs.values()) {
    if (options.dryRun) {
      console.log(`  [dry-run] Would reset ${taskIdentifier} key ${key.slice(0, 12)}...`);
      runKeysReset += 1;
      continue;
    }

    try {
      await idempotencyKeys.reset(taskIdentifier, key);
      console.log(`  Reset ${taskIdentifier} key ${key.slice(0, 12)}...`);
      runKeysReset += 1;
    } catch (err) {
      if (isNotFound(err)) {
        runKeysAlreadyClear += 1;
      } else {
        console.warn(`  Failed to reset ${taskIdentifier} key ${key.slice(0, 12)}...: ${formatError(err)}`);
      }
    }
  }

  if (seenPairs.size === 0) {
    console.log("  No recent runs with idempotency keys found.");
  }

  console.log("\n[3/4] Resetting deterministic global procurement-case keys...");
  let explicitKeysReset = 0;
  let explicitKeysAlreadyClear = 0;

  if (!options.shop) {
    console.log("  Skipped explicit SKU key reset (set SHOPIFY_STORE_DOMAIN or pass --shop <domain>).");
  } else {
    for (const sku of options.skus) {
      const keyParts = ["procurement-case", options.shop, sku];
      if (options.dryRun) {
        console.log(`  [dry-run] Would reset global key ["procurement-case", "${options.shop}", "${sku}"]`);
        explicitKeysReset += 1;
        continue;
      }

      try {
        await idempotencyKeys.reset("procurement-case", keyParts, { scope: "global" });
        console.log(`  Reset global key for ${options.shop} / ${sku}`);
        explicitKeysReset += 1;
      } catch (err) {
        if (isNotFound(err)) {
          console.log(`  Already clear: ${options.shop} / ${sku}`);
          explicitKeysAlreadyClear += 1;
        } else {
          console.warn(`  Failed to reset global key for ${options.shop} / ${sku}: ${formatError(err)}`);
        }
      }
    }
  }

  console.log("\n[4/4] Inspecting open procurement waitpoint tokens...");
  let waitingTokens = 0;
  for await (const _token of wait.listTokens({
    status: "WAITING",
    tags: ["procurement"],
    period: options.period,
  })) {
    waitingTokens += 1;
  }
  console.log(
    `  Found ${waitingTokens} WAITING waitpoint token(s) (new runs get fresh Resend thread_ids, so stale tokens will not match new threads).`
  );

  console.log("\nSummary:");
  console.log(`  Runs canceled:              ${canceledCount}` + (cancelSkippedCount ? ` (${cancelSkippedCount} skipped)` : ""));
  console.log(`  Run idempotency keys reset: ${runKeysReset}` + (runKeysAlreadyClear ? ` (${runKeysAlreadyClear} already clear)` : ""));
  console.log(`  Explicit SKU keys reset:    ${explicitKeysReset}` + (explicitKeysAlreadyClear ? ` (${explicitKeysAlreadyClear} already clear)` : ""));
  console.log(`  Open WAITING tokens:        ${waitingTokens}`);
}

main().catch((err) => {
  console.error(`Error: ${formatError(err)}`);
  process.exitCode = 1;
});
