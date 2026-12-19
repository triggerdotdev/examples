export type MediaRequest = {
  type: "image" | "video";
  prompt: string;
  aspect_ratio?: string;
  model?: string;
  duration?: number;
};
type Options = {
  key: string;
  limit: number;
  request?: typeof fetch;
  pause?: () => Promise<void>;
  token?: string;
  signal?: AbortSignal;
};
type Row = Record<string, unknown>;

function usd(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    throw new Error("Invalid USD amount");
  return value;
}

export async function generate(input: MediaRequest, options: Options) {
  const { key, limit, request = fetch, signal } = options;
  const sandbox = key.startsWith("pr_test_");
  if (!/^pr_(test_[a-f0-9]{48}|live_[a-f0-9]{64})$/.test(key))
    throw new Error("Set a Pixel Router API key");
  const { type, prompt, duration } = input;
  if (!["image","video"].includes(type) || !prompt?.trim() || !usd(limit))
    throw new Error("Expected media type, prompt and positive spending limit");
  const body = { type, prompt, model: input.model ?? "auto", max_cost: limit,
    aspect_ratio: input.aspect_ratio ?? "16:9",
    ...(!sandbox && type === "video" && duration !== undefined ? {duration} : {}) };

  async function api(path: string, payload?: object, token?: string): Promise<Row> {
    const timeout = AbortSignal.timeout(45000);
    const response = await request("https://pixelrouter.ai/v1/" + path, {
      method: payload ? "POST" : "GET", redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json",
        ...(token ? {"Idempotency-Key": token} : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (!response.ok) throw new Error("Pixel Router HTTP " + response.status);
    const row = await response.json() as Row;
    if (row?.sandbox !== sandbox) throw new Error("Unexpected Pixel Router mode");
    return row;
  }
  function verify(row: Row) {
    const price = usd(row.cost_usd);
    const model = row.model;
    if (row.type !== type || typeof model !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(model) ||
        (body.model !== "auto" && model !== body.model) || price > body.max_cost)
      throw new Error("Unexpected or over-budget Pixel Router response");
    return { price, model };
  }
  // Requote the exact model chosen by Auto without raising its original ceiling.
  const quotes = body.model === "auto" ? 2 : 1;
  let cost = 0;
  for (let i = 0; i < quotes; i++) {
    const { price, model } = verify(await api("quotes", body));
    cost = price;
    body.model = model;
    body.max_cost = price || Math.min(0.000001, body.max_cost);
  }
  const balance = await api("balance");
  if (balance.frozen !== false || usd(balance.available_usd) < cost ||
      (balance.key_remaining_usd != null && usd(balance.key_remaining_usd) < cost))
    throw new Error("Check Pixel Router balance and key limit");

  // A timeout after submission can still result in a billable job. Never resubmit.
  let job = await api("generations", body, options.token ?? crypto.randomUUID());
  const id = job.id;
  if (typeof id !== "string" || !id.startsWith(sandbox ? "gen_" : "live_") ||
      !/^(gen|live)_[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))
    throw new Error("Invalid Pixel Router receipt");
  const deadline = Date.now() + 900000;
  for (;;) {
    cost = verify(job).price;
    if (job.id !== id) throw new Error("Pixel Router receipt changed");
    if (job.status === "completed") break;
    if ((job.status !== "pending" && job.status !== "unknown") || Date.now() >= deadline)
      throw new Error("Check Pixel Router activity before retrying " + id);
    if (options.pause) await options.pause();
    else await new Promise(resolve => setTimeout(resolve, 5000));
    job = await api("generations/" + id);
  }
  const raw = job.output;
  if (typeof raw !== "string") throw new Error("Missing Pixel Router output");
  const url = new URL(sandbox && raw.startsWith("/media/") ? "https://pixelrouter.ai" + raw : raw);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      (sandbox && (url.hostname !== "pixelrouter.ai" || !url.pathname.startsWith("/media/"))))
    throw new Error("Invalid Pixel Router output");
  return { url: url.href, model: body.model, id, sandbox, costUsd: sandbox ? 0 : cost };
}
