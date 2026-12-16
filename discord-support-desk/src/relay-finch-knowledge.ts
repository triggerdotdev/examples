import { readFileSync } from "node:fs";

export const relayFinchDocIds = ["getting-started", "signing", "retries"] as const;
export type RelayFinchDocId = (typeof relayFinchDocIds)[number];

const docTitles: Record<RelayFinchDocId, string> = {
  "getting-started": "Relay Finch quickstart",
  signing: "Verify Relay Finch deliveries",
  retries: "Retries and duplicate deliveries",
};

export const relayFinchDocs: readonly Readonly<{
  id: RelayFinchDocId;
  title: string;
  path: string;
}>[] = relayFinchDocIds.map((id) => ({
  id,
  title: docTitles[id],
  path: `docs/product/${id}.md`,
}));

export function getRelayFinchDoc(id: string) {
  const doc = relayFinchDocs.find((entry) => entry.id === id);
  if (doc) {
    return { ...doc, contents: readFileSync(doc.path, "utf8") };
  }
}

export function formatRelayFinchSource(id: string): string | undefined {
  const doc = relayFinchDocs.find((entry) => entry.id === id);
  if (doc) {
    return `${doc.title} (${doc.path})`;
  }
}
