import { idempotencyKeys, logger, webhook, webhooks } from "@trigger.dev/sdk";
import { parseCallReport } from "../lib/call-report";
import { screenCandidate } from "./screen-candidate";

type VapiEvent = { message: { type: string } };

export const vapi = webhooks.endpoint.define({ id: "vapi", source: webhooks.vapi<VapiEvent>() });

export const onCallEnd = webhook({
  id: "vapi-end-of-call",
  endpoint: vapi,
  filter: "event.message.type == 'end-of-call-report'",
  onEvent: async ({ event }) => {
    const input = parseCallReport(event);
    if (!input) {
      logger.warn("Delivery is not a usable end-of-call report");
      return;
    }
    await screenCandidate.trigger(input, {
      idempotencyKey: await idempotencyKeys.create(input.callId, { scope: "global" }),
      tags: [`call_${input.callId}`],
    });
  },
});
