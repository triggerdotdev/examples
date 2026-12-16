// Starts a 7-day Patchwren trial for a test customer, on a Stripe test clock so you can move time forward.
import Stripe from "stripe";
import { product } from "../src/patchwren/product.ts";

const key = process.env.STRIPE_SECRET_KEY ?? "";
const email = process.env.TEST_CUSTOMER_EMAIL ?? "";

if (!key.startsWith("sk_test_")) {
  throw new Error("Set STRIPE_SECRET_KEY to a sandbox secret key (sk_test_...). This script never runs live.");
}
if (!email) throw new Error("Set TEST_CUSTOMER_EMAIL to the email address on your Resend account.");

const stripe = new Stripe(key);
const lookupKey = "patchwren_team_monthly";

// Reuse the price on later runs, so each run doesn't create another product.
const existing = await stripe.prices.list({ lookup_keys: [lookupKey], limit: 1 });
const price =
  existing.data[0] ??
  (await stripe.prices.create({
    lookup_key: lookupKey,
    unit_amount: 2900,
    currency: "usd",
    recurring: { interval: "month" },
    product_data: { name: `${product.name} ${product.plan.name}` },
  }));

const clock = await stripe.testHelpers.testClocks.create({
  frozen_time: Math.floor(Date.now() / 1000),
  name: `${product.name} trial`,
});

const customer = await stripe.customers.create({
  email,
  name: "Sam Rivera",
  test_clock: clock.id,
  payment_method: "pm_card_visa",
  invoice_settings: { default_payment_method: "pm_card_visa" },
  // Links the Stripe customer to their workspace in your product, where the usage lives.
  metadata: { workspace_id: "ws_demo_trial" },
});

const subscription = await stripe.subscriptions.create({
  customer: customer.id,
  items: [{ price: price.id }],
  trial_period_days: product.plan.trialDays,
});

console.log(`Started a ${product.plan.trialDays}-day trial.

  Customer:      ${customer.id}
  Subscription:  ${subscription.id}
  Test clock:    ${clock.id}

Next, move the clock to day 4, when Stripe warns that the trial ends in 3 days:

  pnpm advance-clock 4`);
