import type { Vapi } from "@vapi-ai/server-sdk";
import { z } from "zod";

export const CLAIMS_OUTPUT_NAME = "candidate_claims";

export const CLAIMS_DESCRIPTION =
  "Every claim the candidate made on the call about a project they built, a library or framework they used in a project, or a programming language they use. Include only what the candidate said, never the assistant's questions. Return an empty array when the candidate made no such claim.";

export const Claim = z.object({
  kind: z
    .enum(["project", "library", "language"])
    .describe("project: the candidate built a named project. library: a project uses a library or framework. language: the candidate or a project uses a programming language."),
  project: z.string().describe("The project name as the candidate said it. Empty string when the claim is not about one project."),
  subject: z.string().describe("For project: what the project does. For library: the library or framework name. For language: the language name."),
  quote: z.string().describe("The candidate's own words for this claim, copied from the transcript."),
});
export type Claim = z.infer<typeof Claim>;

// openapi-3.0 drops "$schema" and io: "input" drops "additionalProperties", which leaves the plain shape that Vapi takes.
export const claimsJsonSchema = z.toJSONSchema(z.array(Claim), { io: "input", target: "openapi-3.0" }) as Vapi.JsonSchema;

const ReportEvent = z.object({
  message: z.object({
    type: z.literal("end-of-call-report"),
    call: z.object({ id: z.string() }),
    artifact: z
      .object({
        variableValues: z.record(z.string(), z.unknown()).optional(),
        structuredOutputs: z.record(z.string(), z.object({ name: z.string(), result: z.unknown() })).optional(),
      })
      .optional(),
  }),
});

export const CallReport = z.object({
  callId: z.string(),
  githubUsername: z.string(),
  candidateEmail: z.string(),
  claims: z.array(Claim),
});
export type CallReport = z.infer<typeof CallReport>;

export function parseCallReport(event: unknown): CallReport | null {
  const parsed = ReportEvent.safeParse(event);
  if (!parsed.success) return null;
  const { call, artifact } = parsed.data.message;
  const vars = artifact?.variableValues ?? {};
  const output = Object.values(artifact?.structuredOutputs ?? {}).find((o) => o.name === CLAIMS_OUTPUT_NAME);
  const claims = z.array(Claim).safeParse(output?.result);
  return {
    callId: call.id,
    githubUsername: String(vars.githubUsername ?? "").trim(),
    candidateEmail: String(vars.candidateEmail ?? "").trim(),
    claims: claims.success ? claims.data.filter((c) => c.subject.trim() !== "") : [],
  };
}
