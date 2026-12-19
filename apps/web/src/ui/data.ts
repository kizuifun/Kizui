import type { history, routeQuote, spreads } from "../handlers.ts";
import { REFRESH_MS } from "./site.ts";
import { useApi } from "./useApi.ts";

/* The shapes come from the handlers themselves, so a page cannot drift from its route. */

export type Spreads = Awaited<ReturnType<typeof spreads>>;
export type Stock = Spreads["stocks"][number];
/** Only an answer about buying carries a verdict and a round trip. */
export type RouteQuote = Awaited<ReturnType<typeof routeQuote>> & { readonly verdict?: Stock["verdict"]; readonly roundTripUsd?: string | null };
export type RoutePool = RouteQuote["pools"][number];
export type History = Awaited<ReturnType<typeof history>>;

interface ChainStatus {
  readonly blockNumber: string;
  readonly newestSnapshot: { readonly takenAt: string } | null;
}

export const SPREADS_PATH = "/api/spreads";

export const useSpreads = () => useApi<Spreads>(SPREADS_PATH, REFRESH_MS);
export const useChainStatus = () => useApi<ChainStatus>("/api/chain-status", REFRESH_MS / 2);

export interface RouteRequest {
  readonly symbol: string;
  readonly usdSize: string;
  readonly side: "buy" | "sell";
  readonly slippageBps: string;
}
export const useRouteQuote = (request: RouteRequest | null) =>
  useApi<RouteQuote>(request && `/api/route-quote?${new URLSearchParams({ ...request })}`, REFRESH_MS);

/** Whether a token only shares its ticker with another. The API prices the deepest of them and no other. */
export const isCopy = (stock: { symbol: string; token: string; wallStPrice?: string | null }, { stocks, unquoted }: Spreads): boolean =>
  (stock.wallStPrice ?? null) === null && [...stocks, ...unquoted].some((s) => s.symbol === stock.symbol && s.token !== stock.token);
