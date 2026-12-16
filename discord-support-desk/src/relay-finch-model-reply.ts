import { formatRelayFinchSource } from "./relay-finch-knowledge.ts";

const followUp = "I couldn’t find a supported answer in the Relay Finch guides. What setup step, HTTP status, or delivery header are you investigating?";

export function formatRelayFinchModelReply(reply: string): { text: string; sources: string[] } {
  const match = reply.trim().match(/^([\s\S]+)\nSources: ([a-z-]+(?:, *[a-z-]+)*)$/);
  if (!match) return { text: followUp, sources: [] };

  const text = match[1].trim();
  const ids = [...new Set(match[2].split(",").map((id) => id.trim()))];
  const sources = ids.map(formatRelayFinchSource);
  if (!text || text.length > 1500 || sources.some((source) => source === undefined)) {
    return { text: followUp, sources: [] };
  }

  const citations = sources.filter((source) => source !== undefined);
  return {
    text: `${text}\n\n**Sources**\n${citations.map((source) => `- ${source}`).join("\n")}`,
    sources: citations,
  };
}
