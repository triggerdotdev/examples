import event from "../fixtures/discord-application-authorized.json" with { type: "json" };
import target from "../fixtures/support-target.json" with { type: "json" };
import { planSupportOnboarding } from "../src/support-onboarding.ts";

const receipt = planSupportOnboarding(event, target);
console.log(JSON.stringify({ source: "local-fixture", receipt }, null, 2));
if (receipt.status !== "ready") process.exitCode = 1;
