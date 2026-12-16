"use client";

import Vapi from "@vapi-ai/web";
import { useRef, useState } from "react";

type Phase = "idle" | "connecting" | "live" | "ended" | "error";

export function CallForm() {
  const [githubUsername, setGithubUsername] = useState("");
  const [candidateEmail, setCandidateEmail] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [callId, setCallId] = useState<string | null>(null);
  const vapiRef = useRef<Vapi | null>(null);
  const ready = githubUsername.trim() !== "" && candidateEmail.trim() !== "";

  async function start() {
    const vapi = new Vapi(process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY!);
    vapiRef.current = vapi;
    vapi.on("call-start", () => setPhase("live"));
    vapi.on("call-end", () => setPhase("ended"));
    // Leave as soon as Vapi says the call is over. If the page waits, Vapi removes it and the SDK logs an error.
    vapi.on("message", (m) => {
      if (m.type === "status-update" && m.status === "ended") vapi.end();
    });
    vapi.on("error", () => setPhase((p) => (p === "connecting" ? "error" : p)));
    setPhase("connecting");
    const call = await vapi.start(process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID!, {
      variableValues: { githubUsername: githubUsername.trim(), candidateEmail: candidateEmail.trim() },
    });
    setCallId(call?.id ?? null);
  }

  if (phase === "live" || phase === "connecting") {
    return (
      <div className="card">
        <p role="status" className="status">
          <span className="live-dot" aria-hidden="true" />
          {phase === "live" ? "Call in progress" : "Connecting..."}
        </p>
        <p className="text">Answer out loud. The assistant hangs up after the last question.</p>
        <div>
          <button type="button" className="btn-secondary" onClick={() => vapiRef.current?.end()}>End call</button>
        </div>
      </div>
    );
  }

  if (phase === "ended") {
    return (
      <div className="card">
        <p role="status" className="status">Call ended. Thanks!</p>
        <p className="text">We check your answers against your public GitHub and email you.</p>
        {callId && <p className="hint">Call reference: {callId}</p>}
      </div>
    );
  }

  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        void start();
      }}
    >
      <div className="field">
        <label htmlFor="githubUsername">GitHub username</label>
        <input id="githubUsername" name="githubUsername" value={githubUsername} onChange={(e) => setGithubUsername(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="candidateEmail">Email</label>
        <input id="candidateEmail" name="candidateEmail" type="email" placeholder="you@example.com" value={candidateEmail} onChange={(e) => setCandidateEmail(e.target.value)} />
      </div>
      {phase === "error" && <p role="alert" className="text">The call could not start. Check your microphone and try again.</p>}
      <div className="row">
        <button type="submit" className="btn" disabled={!ready}>Start screening call</button>
        {!ready && <span className="hint">Fill in both fields to start.</span>}
      </div>
    </form>
  );
}
