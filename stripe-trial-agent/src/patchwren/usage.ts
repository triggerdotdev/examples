import { features, type FeatureId } from "./product.ts";

// Seeded product usage, the part Stripe can't see. In your app this comes from your
// database or analytics; the Stripe customer's `workspace_id` metadata links the two.

type Workspace = {
  signUpAnswers: { role: string; teamSize: number; why: string; codeHost: string };
  // Days are counted from the start of the trial.
  entries: { title: string; tag: "New" | "Improved" | "Fixed"; writtenBy: "hand"; day: number }[];
  publicPageViews: number;
  subscribers: number;
  teammatesInvited: number;
  featuresUsed: FeatureId[];
  lastActiveDay: number;
};

const workspaces: Record<string, Workspace> = {
  ws_demo_trial: {
    signUpAnswers: {
      role: "Engineering lead",
      teamSize: 6,
      why: "Customers keep asking what changed between releases.",
      codeHost: "GitHub",
    },
    entries: [
      { title: "Dark mode for dashboards", tag: "New", writtenBy: "hand", day: 0 },
      { title: "CSV export for reports", tag: "New", writtenBy: "hand", day: 1 },
      { title: "Search is twice as fast", tag: "Improved", writtenBy: "hand", day: 1 },
      { title: "Report dates now use your time zone", tag: "Fixed", writtenBy: "hand", day: 2 },
    ],
    publicPageViews: 12,
    subscribers: 0,
    teammatesInvited: 0,
    featuresUsed: ["entries"],
    lastActiveDay: 2,
  },
};

export function getWorkspaceUsage(workspaceId: string) {
  const workspace = workspaces[workspaceId];
  if (!workspace) return null;

  return {
    ...workspace,
    featuresNotTried: features
      .filter((feature) => !workspace.featuresUsed.includes(feature.id))
      .map((feature) => feature.name),
  };
}
