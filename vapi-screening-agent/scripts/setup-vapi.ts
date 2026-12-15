import { VapiClient, type Vapi } from "@vapi-ai/server-sdk";
import { CLAIMS_DESCRIPTION, CLAIMS_OUTPUT_NAME, claimsJsonSchema } from "../src/lib/call-report";
import { env } from "../src/lib/env";
import { COMPANY, END_CALL_PHRASE, FIRST_MESSAGE, MAX_CALL_SECONDS, systemPrompt } from "../src/lib/questions";

const vapi = new VapiClient({ token: env("VAPI_PRIVATE_KEY") });

let outputId = process.env.VAPI_STRUCTURED_OUTPUT_ID;
if (!outputId) {
  const output = await vapi.structuredOutputs.structuredOutputControllerCreate({
    name: CLAIMS_OUTPUT_NAME,
    type: "ai",
    description: CLAIMS_DESCRIPTION,
    schema: claimsJsonSchema,
  });
  outputId = output.id;
  console.log(`VAPI_STRUCTURED_OUTPUT_ID=${outputId}`);
}

let credentialId = process.env.VAPI_CREDENTIAL_ID;
if (!credentialId) {
  // @vapi-ai/server-sdk 3.0.0 has no credentials resource, so this one call uses the REST API.
  const body: Vapi.CreateWebhookCredentialDto & { provider: "webhook" } = {
    provider: "webhook",
    name: `${COMPANY} webhook signature`,
    authenticationPlan: {
      type: "hmac",
      secretKey: env("VAPI_WEBHOOK_SECRET"),
      algorithm: "sha256",
      signatureHeader: "x-vapi-signature",
      signatureEncoding: "hex",
      includeTimestamp: false,
      // Vapi signs "{timestamp}.{body}" unless told otherwise; Trigger.dev checks the raw body only.
      payloadFormat: "{body}",
    },
  };
  const res = await fetch("https://api.vapi.ai/credential", {
    method: "POST",
    headers: { Authorization: `Bearer ${env("VAPI_PRIVATE_KEY")}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Creating the Vapi credential failed with ${res.status}: ${await res.text()}`);
  credentialId = ((await res.json()) as { id: string }).id;
  console.log(`VAPI_CREDENTIAL_ID=${credentialId}`);
}

const config = {
  name: `${COMPANY} screening call`,
  firstMessage: FIRST_MESSAGE,
  model: {
    provider: "anthropic" as const,
    model: "claude-sonnet-5" as const,
    messages: [{ role: "system" as const, content: systemPrompt() }],
  },
  maxDurationSeconds: MAX_CALL_SECONDS,
  endCallPhrases: [END_CALL_PHRASE],
  server: { url: env("TRIGGER_WEBHOOK_URL"), credentialId },
  serverMessages: ["end-of-call-report" as const],
  artifactPlan: { structuredOutputIds: [outputId] },
};

const existing = process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID;
if (existing) {
  await vapi.assistants.update({ id: existing, ...config });
  console.log(`Updated assistant ${existing} to send reports to ${config.server.url}`);
} else {
  const assistant = await vapi.assistants.create(config);
  console.log(`NEXT_PUBLIC_VAPI_ASSISTANT_ID=${assistant.id}`);
}
