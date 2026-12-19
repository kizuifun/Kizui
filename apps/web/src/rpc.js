import { robinhoodChain } from "@kizui/sdk";

/**
 * RPC_URLS is a comma-separated list, tried in order. Unset means the chain's public RPC.
 * @param {string | undefined} value
 * @returns {string[]}
 */
export function parseRpcUrls(value) {
  const urls = (value ?? "").split(",").map((u) => u.trim()).filter(Boolean);
  return urls.length > 0 ? urls : [robinhoodChain.rpcUrl];
}

/**
 * The hosts that answered. Paid RPC URLs carry a key in the path, so only the host is ever shown or stored.
 * @param {string[]} urls
 * @returns {string}
 */
export function rpcLabel(urls) {
  return [...new Set(urls.map((u) => new URL(u).host))].join(", ");
}

/**
 * An error's message for the log, with every URL cut down to its host.
 * @param {unknown} err
 * @returns {string}
 */
export function describeError(err) {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return text.replace(/\b[a-z]+:\/\/[^\s"'<>]+/gi, (url) => {
    try {
      return new URL(url).host;
    } catch {
      return "<url>";
    }
  });
}
