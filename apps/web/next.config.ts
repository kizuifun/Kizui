import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";

const NO_STORE = "private, no-cache, no-store, must-revalidate";
const ONE_DAY = "public, max-age=86400";
const FOREVER = "public, max-age=31536000, immutable";

const nextConfig: NextConfig = {
  // Stop next dev from writing an AGENTS.md into the app.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  // For next dev. On Cloudflare worker.ts answers this address, with status 500.
  rewrites: async () => ({ beforeFiles: [{ source: "/500", destination: "/server-error" }], afterFiles: [], fallback: [] }),
  // On Cloudflare, files in public/ and /_next/static are served before the
  // Worker runs and take their headers from public/_headers. Keep the two in step.
  async headers() {
    const cache = (source: string, value: string) => ({ source, headers: [{ key: "Cache-Control", value }] });
    return [
      cache("/((?!_next/static/|fonts/|wallets/|stocks/|tokens/|logo|favicon).*)", NO_STORE),
      cache("/fonts/:path*", FOREVER),
      cache("/(logo.*|favicon.*|wallets/.*|stocks/.*|tokens/.*)", ONE_DAY),
    ];
  },
};

export default async function config(phase: string): Promise<NextConfig> {
  // Gives next dev the bindings in wrangler.jsonc. A build has no use for them.
  if (phase === PHASE_DEVELOPMENT_SERVER) await initOpenNextCloudflareForDev();
  return nextConfig;
}
