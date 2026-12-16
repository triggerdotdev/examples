// Replies route on the reply-to address: trials@x.resend.app becomes trials+cus_123@x.resend.app,
// and Resend receives mail for any address at your .resend.app domain.

export function replyToFor(customerId: string, replyTo: string) {
  const [local, domain] = replyTo.split("@");
  return `${local}+${customerId}@${domain}`;
}

export function customerIdFrom(addresses: string[]) {
  for (const address of addresses) {
    const match = address.match(/\+(cus_[A-Za-z0-9]+)@/);
    if (match) return match[1];
  }
  return null;
}

// "Sam Rivera <sam@example.com>" -> "sam@example.com"
export function bareAddress(from: string) {
  return (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();
}

// Keeps only what the customer wrote, not the quoted email below it.
// Gmail can wrap its "On <date>, <name> wrote:" line in two, so it's matched across lines.
export function stripQuotedReply(text: string) {
  const normalized = text.replace(/\r\n/g, "\n");
  const quoteStart = normalized.search(/^(On [^\n]*(\n[^\n]*)?wrote:\s*$|>)/m);
  return (quoteStart === -1 ? normalized : normalized.slice(0, quoteStart)).trim();
}
