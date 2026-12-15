// Moves the latest Patchwren test clock to a day of the trial: 4 fires trial_will_end, 8 ends the trial and charges the card.
import Stripe from "stripe";
import { product } from "../src/patchwren/product.ts";

const key = process.env.STRIPE_SECRET_KEY ?? "";
if (!key.startsWith("sk_test_")) {
  throw new Error("Set STRIPE_SECRET_KEY to a sandbox secret key (sk_test_...).");
}

const day = Number(process.argv[2]);
if (!Number.isInteger(day) || day < 1) {
  throw new Error("Pass the day of the trial to move to, for example: pnpm advance-clock 4");
}

const stripe = new Stripe(key);

const clocks = await stripe.testHelpers.testClocks.list({ limit: 100 });
const clock = clocks.data
  .filter((c) => c.name === `${product.name} trial`)
  .sort((a, b) => b.created - a.created)[0];
if (!clock) throw new Error("No Patchwren test clock found. Run pnpm start-trial first.");

// Test clocks count from when the trial started, which is when the clock was created.
const target = clock.created + day * 24 * 60 * 60;
if (target <= clock.frozen_time) {
  throw new Error(`The clock is already past day ${day}. Run pnpm start-trial for a new trial.`);
}

await stripe.testHelpers.testClocks.advance(clock.id, { frozen_time: target });
process.stdout.write(`Moving ${clock.id} to day ${day}`);

// Stripe advances the clock in the background and sends the events once it's ready.
let status = "advancing";
while (status === "advancing") {
  await new Promise((resolve) => setTimeout(resolve, 2000));
  status = (await stripe.testHelpers.testClocks.retrieve(clock.id)).status;
  process.stdout.write(".");
}
console.log(`\nThe clock is ${status}, on day ${day} of the trial.`);
