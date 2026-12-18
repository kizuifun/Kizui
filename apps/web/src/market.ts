import { quoteBuys, type BuyQuotes, type DiscoveryResult, type KizuiClient, type WallStQuote } from "@kizui/sdk";
import type { WallStreet } from "./equity/index.ts";

/** The size every stock is recorded at, and compared at unless another is asked for: 2500 USD, 1e6. */
export const DEFAULT_SIZE_E6 = 2_500_000_000n;

/**
 * Net figures for every discovered stock at one size, or only for `symbols`.
 *
 * A token's symbol is whatever its deployer typed. Where two tokens share one,
 * only the deepest is compared with the Wall Street price; the others are
 * unpriced, so a copy cannot show up as a discount on the real thing.
 */
export function quoteUniverse(
  client: KizuiClient,
  discovery: DiscoveryResult,
  wallStreet: WallStreet,
  usdSizeE6: bigint = DEFAULT_SIZE_E6,
  symbols: ReadonlySet<string> | null = null,
): Promise<BuyQuotes> {
  const taken = new Set<string>();
  const stocks = discovery.stocks.filter((s) => symbols === null || symbols.has(s.symbol));
  const items = stocks.map((s) => {
    const quote: WallStQuote = wallStreet.quotes.get(s.symbol)!;
    const wallSt = taken.has(s.symbol) ? { ...quote, priceE18: null } : quote;
    taken.add(s.symbol);
    return { stock: s.address, wallSt };
  });
  return quoteBuys({ client, discovery, items, usdSizeE6, compareWeth: false });
}
