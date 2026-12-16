import assert from "node:assert/strict";
import { test } from "node:test";
import { bareAddress, customerIdFrom, replyToFor, stripQuotedReply } from "./email-address.ts";

test("a reply-to address carries the customer ID there and back", () => {
  const address = replyToFor("cus_Abc123", "trials@example.resend.app");
  assert.equal(address, "trials+cus_Abc123@example.resend.app");
  assert.equal(customerIdFrom(["someone@example.com", address]), "cus_Abc123");
  assert.equal(customerIdFrom(["trials@example.resend.app"]), null);
});

test("a sender's display name is dropped", () => {
  assert.equal(bareAddress("Sam Rivera <Sam@Example.com>"), "sam@example.com");
  assert.equal(bareAddress("sam@example.com"), "sam@example.com");
});

test("only the customer's words are kept, not the quoted email", () => {
  const reply = [
    "Does GitHub sync work with private repos?",
    "",
    "On Fri, Dec 11, 2026 at 9:02 AM Patchwren <",
    "onboarding@resend.dev> wrote:",
    "> Hi Sam,",
  ].join("\n");
  assert.equal(stripQuotedReply(reply), "Does GitHub sync work with private repos?");
});
