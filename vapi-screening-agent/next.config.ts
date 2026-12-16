import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // AGENTS.md is written by hand, so `next dev` must not add its own block to it.
  agentRules: false,
};

export default nextConfig;
