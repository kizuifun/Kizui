import { robinhoodChain } from "@kizui/sdk";

/** RPC_URLS is a comma-separated list, tried in order. Unset means the chain's public RPC. */
export function parseRpcUrls(value: string | undefined): string[] {
  const urls = (value ?? "").split(",").map((u) => u.trim()).filter(Boolean);
  return urls.length > 0 ? urls : [robinhoodChain.rpcUrl];
}

/** The hosts that answered. Paid RPC URLs carry a key in the path, so only the host is ever shown or stored. */
export function rpcLabel(urls: readonly string[]): string {
  return [...new Set(urls.map((u) => new URL(u).host))].join(", ");
}

/** An error's message for the log, with every URL cut down to its host. */
export function describeError(err: unknown): string {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return text.replace(/\b[a-z]+:\/\/[^\s"'<>]+/gi, (url) => {
    try {
      return new URL(url).host;
    } catch {
      return "<url>";
    }
  });
}
