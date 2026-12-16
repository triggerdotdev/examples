import { BrandHeader } from "./brand-header";
import { CallForm } from "./call-form";

export default function Home() {
  return (
    <>
      <BrandHeader where="Candidate" />
      <main className="narrow">
        <h1 style={{ fontSize: 32 }}>Screening call</h1>
        <p className="text">Answer five short questions about projects on your public GitHub. The call runs in this browser tab, so you need a microphone. It ends by itself after 5 minutes.</p>
        <CallForm />
      </main>
    </>
  );
}
