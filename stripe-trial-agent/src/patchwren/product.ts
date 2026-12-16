// Patchwren is the invented product this demo sells. Swap this file for your own product.

export const product = {
  name: "Patchwren",
  pitch:
    "A changelog tool for software teams: write what you shipped, publish it, and tell your users.",
  plan: { name: "Team", price: "$29 a month", trialDays: 7 },
  sender: { name: "Jonah", role: "founder of Patchwren" },
};

export type FeatureId =
  | "entries"
  | "github-sync"
  | "email-digest"
  | "widget"
  | "slack"
  | "custom-domain";

export type Feature = {
  id: FeatureId;
  name: string;
  whatItDoes: string;
  howToStart: string;
  minutes: number;
};

export const features: Feature[] = [
  {
    id: "entries",
    name: "Changelog entries",
    whatItDoes:
      "Write an entry, tag it New, Improved or Fixed, and publish it to your public changelog page.",
    howToStart: "Entries > New entry.",
    minutes: 5,
  },
  {
    id: "github-sync",
    name: "GitHub sync",
    whatItDoes:
      "Connect a repository and Patchwren drafts an entry from every merged pull request labelled `changelog`. You edit the draft and publish it.",
    howToStart:
      "Settings > Integrations > GitHub, pick the repository, then add the `changelog` label to a pull request.",
    minutes: 5,
  },
  {
    id: "email-digest",
    name: "Email digest",
    whatItDoes:
      "Readers subscribe on your public page and get one email a week with the entries you published.",
    howToStart: "Settings > Subscribers, turn on the digest and the sign-up form.",
    minutes: 3,
  },
  {
    id: "widget",
    name: "What's new widget",
    whatItDoes:
      "A bell in your own app that opens your latest entries and shows a dot when there's something new.",
    howToStart: "Settings > Widget, copy the script tag into your app's layout.",
    minutes: 10,
  },
  {
    id: "slack",
    name: "Slack announcements",
    whatItDoes: "Posts every entry you publish to a Slack channel you choose.",
    howToStart: "Settings > Integrations > Slack, choose the channel.",
    minutes: 2,
  },
  {
    id: "custom-domain",
    name: "Custom domain",
    whatItDoes: "Serves your public page at an address like changelog.yourcompany.com.",
    howToStart: "Settings > Domain, add the CNAME record it shows you.",
    minutes: 10,
  },
];
