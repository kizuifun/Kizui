import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Stop next dev from writing an AGENTS.md into the app.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
