import { COMPANY } from "./questions";
import type { CheckedClaim, Verdict } from "./verdict";

export type Report = {
  username: string;
  profileUrl: string | null;
  repoCount: number;
  skipReason: string | null;
  claims: CheckedClaim[];
};
export type Decision = { decision: "approve" | "reject"; reason: string };

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// Inline styles only: Gmail drops <style> blocks and SVG.
const BODY = "font-family:Inter,Arial,sans-serif;font-size:15px;line-height:1.5;color:#16202B;max-width:640px";
const MUTED = "color:#3B4652";
const CHIP: Record<Verdict, string> = {
  Verified: "background:#DFF0E7;color:#17583A",
  "Partly verified": "background:#FCEBD3;color:#7A4300",
  "Can't verify from public GitHub": "background:#E6EAEE;color:#36414C",
};

// "https://github.com/u/repo/blob/main/a/b.txt" -> "repo/a/b.txt"
function evidenceLabel(url: string): string {
  const parts = new URL(url).pathname.split("/").map(decodeURIComponent);
  return `${parts[2]}/${parts.slice(5).join("/")}`;
}

function claimCard(c: CheckedClaim): string {
  const link = c.evidenceUrl ? `<a href="${esc(c.evidenceUrl)}" style="color:#1E5AA8">${esc(evidenceLabel(c.evidenceUrl))}</a>` : "No file.";
  return `<div style="border:1px solid #DCE3EA;border-radius:8px;padding:14px 16px;margin:0 0 10px">
<div><span style="display:inline-block;padding:3px 8px;border-radius:4px;font-size:13px;font-weight:600;${CHIP[c.verdict]}">${esc(c.verdict)}</span> &ldquo;${esc(c.claim.quote)}&rdquo;</div>
<div style="font-size:14px;margin-top:6px;${MUTED}">${esc(c.note)} ${link}</div>
</div>`;
}

export function managerEmail(report: Report, decisionUrl: string): { subject: string; html: string } {
  const who = report.username || "(no username)";
  const profile = report.profileUrl
    ? `<a href="${esc(report.profileUrl)}" style="color:#1E5AA8">${esc(report.profileUrl.replace("https://", ""))}</a>`
    : "no GitHub profile";
  const html = `<div style="${BODY}">
<h1 style="font-family:'Space Grotesk',Arial,sans-serif;font-size:24px;font-weight:600;margin:0 0 12px">Claim report for ${esc(who)}</h1>
<p style="margin:0 0 8px;${MUTED}">GitHub profile: ${profile}. The candidate typed this username on the demo page. This app does not check who owns the account.</p>
<p style="margin:0 0 16px;${MUTED}">Public repos found: ${report.repoCount}. Claims from the call: ${report.claims.length}.</p>
${report.skipReason ? `<p style="margin:0 0 16px;padding:12px 16px;background:#F3F6F9;border-radius:8px"><strong>Nothing was checked.</strong> ${esc(report.skipReason)}</p>` : ""}
${report.claims.map(claimCard).join("\n")}
<div style="margin-top:20px;padding-top:18px;border-top:1px solid #DCE3EA">
<a href="${esc(decisionUrl)}" style="display:inline-block;background:#1E5AA8;color:#FFFFFF;font-weight:600;text-decoration:none;padding:12px 20px;border-radius:8px">Open the decision page</a>
<p style="margin:10px 0 0;font-size:14px;color:#5A6672">The decision expires in 24 hours.</p>
</div>
</div>`;
  return { subject: `Claim report: ${who}`, html };
}

export function candidateEmail(decision: Decision, report: Report, bookingUrl: string): { subject: string; html: string } {
  if (decision.decision === "approve") {
    return {
      subject: `Next step: your second round with ${COMPANY}`,
      html: `<div style="${BODY}">
<p style="margin:0 0 16px">Thanks for your screening call. We would like to meet you for a second round.</p>
<p style="margin:0">Book a time here: <a href="${esc(bookingUrl)}" style="color:#1E5AA8">${esc(bookingUrl)}</a></p>
</div>`,
    };
  }
  const unconfirmed = report.claims.filter((c) => c.verdict !== "Verified");
  const feedback = report.skipReason
    ? `<p style="margin:0 0 16px">We could not check your claims. ${esc(report.skipReason)}</p>`
    : unconfirmed.length
      ? `<p style="margin:0 0 12px">Here is what we could not fully confirm from your public GitHub:</p>
<ul style="margin:0 0 16px;padding-left:22px;${MUTED}">${unconfirmed
          .map((c) => `<li style="margin:0 0 8px">${esc(c.claim.subject)}: ${esc(c.note)}</li>`)
          .join("")}</ul>`
      : `<p style="margin:0 0 16px">We could confirm your project claims from your public GitHub.</p>`;
  const reason = decision.reason.trim()
    ? `<p style="margin:0;padding:14px 16px;background:#F3F6F9;border-radius:8px">Note from the hiring manager: ${esc(decision.reason.trim())}</p>`
    : "";
  return {
    subject: `Your screening call with ${COMPANY}`,
    html: `<div style="${BODY}">
<p style="margin:0 0 16px">Thanks for your screening call. We will not move forward right now.</p>
${feedback}
${reason}
</div>`,
  };
}
