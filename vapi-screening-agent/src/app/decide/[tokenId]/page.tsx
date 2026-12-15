import { Suspense } from "react";
import { connection } from "next/server";
import { wait } from "@trigger.dev/sdk";
import type { Decision } from "@/lib/report";
import { BrandHeader } from "../../brand-header";
import { decide } from "./actions";

export default function DecidePage({ params }: { params: Promise<{ tokenId: string }> }) {
  return (
    <>
      <BrandHeader where="Hiring manager" />
      <main className="narrow">
        <Suspense fallback={<p className="text">Loading the decision...</p>}>
          <DecisionView params={params} />
        </Suspense>
      </main>
    </>
  );
}

async function DecisionView({ params }: { params: Promise<{ tokenId: string }> }) {
  const { tokenId } = await params;
  // cacheComponents is on and the SDK reads the clock, so the lookup must run at request time inside <Suspense>, not in the prerender.
  await connection();
  const token = await wait.retrieveToken<Decision>(tokenId).catch(() => null);

  if (!token) return <h1 style={{ fontSize: 34 }}>Decision not found.</h1>;
  if (token.status === "TIMED_OUT") {
    return (
      <>
        <h1 style={{ fontSize: 34 }}>This decision has expired.</h1>
        <p className="text">Nobody decided within 24 hours, so the run ended and the candidate got no email.</p>
      </>
    );
  }
  if (token.status === "COMPLETED") {
    const made = token.output?.decision === "approve" ? "Approved" : "Rejected";
    return (
      <>
        <h1 style={{ fontSize: 34 }}>Decision already made: {made}</h1>
        <p className="text">The candidate gets one email. Nothing on this page can change the decision now.</p>
      </>
    );
  }
  return (
    <>
      <h1 style={{ fontSize: 34 }}>Screening decision</h1>
      <p className="text">Read the claim report in your email, then choose. The candidate gets one email.</p>
      <form className="form" style={{ maxWidth: "none" }}>
        <div className="field">
          <label htmlFor="reason">Reason (optional, sent to the candidate if you reject)</label>
          <textarea id="reason" name="reason" rows={4} maxLength={1000} />
        </div>
        <div className="row">
          <button className="btn" formAction={decide.bind(null, tokenId, "approve")}>Approve</button>
          <button className="btn-secondary" style={{ minHeight: 48, fontWeight: 600 }} formAction={decide.bind(null, tokenId, "reject")}>Reject</button>
        </div>
      </form>
    </>
  );
}
