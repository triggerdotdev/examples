import { webhooks } from "@trigger.dev/sdk";
import type { EmailReceivedEvent } from "resend";

// Only the two events the Stripe destination sends. Stripe.Event types `customer` as an ID or an
// expanded object, which a session key can't use; in a webhook it's always the ID.
export type TrialEvent =
  | {
      type: "customer.subscription.trial_will_end";
      data: { object: { customer: string; trial_end: number | null } };
    }
  | {
      type: "invoice.paid";
      data: {
        object: { customer: string; billing_reason: string; amount_paid: number; currency: string };
      };
    };

export const stripeEndpoint = webhooks.endpoint.define({
  id: "stripe",
  source: webhooks.stripe<TrialEvent>(),
});

export const resendEndpoint = webhooks.endpoint.define({
  id: "resend",
  source: webhooks.resend<EmailReceivedEvent>(),
});
