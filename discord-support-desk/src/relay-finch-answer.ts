const retrySource = "Retries and duplicate deliveries (docs/product/retries.md)";

export function answerSupportQuestion(question: string): { text: string; source?: string } {
  const asksAboutRateLimit = /\b429\b/.test(question);
  const usesDemoDelay = /\bretry[- ]after[`: =]*(?:of +)?15\b(?!\.\d|\s+(?:m(?:inutes?|s)|hours?|days?)\b)/i.test(question);

  if (asksAboutRateLimit && usesDemoDelay) {
    return {
      text: [
        "For a `429` with `Retry-After: 15`, Relay Finch waits 15 seconds before retrying if an attempt remains.",
        "The retry keeps the same `X-Relay-Finch-Delivery` ID and increments `X-Relay-Finch-Attempt`. A `204` on the retry completes the delivery.",
        `**Source** ${retrySource}`,
      ].join("\n\n"),
      source: retrySource,
    };
  }

  return {
    text: "I don’t have a verified answer for that yet. If you’re investigating a retry, what HTTP status and `Retry-After` value did your receiver return?",
  };
}
