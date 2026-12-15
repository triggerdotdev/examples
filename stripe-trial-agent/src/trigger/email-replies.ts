import { ApiError, logger, webhook } from "@trigger.dev/sdk";
import { AgentChat } from "@trigger.dev/sdk/chat";
import { resend, stripe } from "../lib/clients.ts";
import { bareAddress, customerIdFrom, stripQuotedReply } from "../lib/email-address.ts";
import { resendEndpoint } from "./endpoints.ts";
import type { trialCloser } from "./trial-closer.ts";

// A reply can't be routed with chat.event: its session key, the customer ID, is inside the
// reply-to address. This task reads it out and hands the reply to that customer's session.
export const emailReplies = webhook({
  id: "email-replies",
  endpoint: resendEndpoint,
  filter: "event.type == 'email.received'",
  onEvent: async ({ event }) => {
    const customerId = customerIdFrom(event.data.to);
    if (!customerId) {
      logger.info("Not a reply to a trial email", { to: event.data.to });
      return;
    }

    const customer = await stripe.customers.retrieve(customerId).catch(() => null);
    // Anyone can email the address, so only the customer's own replies reach the agent.
    if (!customer || customer.deleted || bareAddress(event.data.from) !== customer.email?.toLowerCase()) {
      logger.warn("Reply isn't from the customer", { customerId, from: event.data.from });
      return;
    }

    const { data: email, error } = await resend.emails.receiving.get(event.data.email_id);
    if (error || !email) throw new Error(error?.message ?? "Email not found");

    const text = stripQuotedReply(email.text ?? "");
    if (!text) {
      logger.warn("Reply has no text", { emailId: event.data.email_id });
      return;
    }

    const agent = new AgentChat<typeof trialCloser>({ agent: "trial-closer", id: customerId });
    try {
      await agent.sendAction({
        type: "email.reply",
        messageId: event.data.message_id,
        subject: event.data.subject,
        text,
      });
    } catch (error) {
      // A paid or cancelled trial's session is closed for good (409), so a late reply is only logged.
      if (error instanceof ApiError && error.status === 409) {
        logger.info("The trial is already closed", { customerId });
        return;
      }
      throw error;
    }
  },
});
