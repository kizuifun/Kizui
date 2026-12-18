import type { Address } from "viem";

/*
 * Fixed-point conventions used everywhere in the SDK:
 *   - prices and multipliers: bigint, 1e18 = 1.0           (suffix E18)
 *   - USD amounts:            bigint, 1e6 = 1 USD          (suffix E6)
 *   - token amounts:          bigint, raw smallest units   (suffix Raw)
 *   - basis points:           bigint, 10000 = 100 percent  (suffix Bps)
 * No number, float or parseFloat touches a price, a quote or a decision.
 */

/** Which quote token a pool pairs the stock with. */
export type QuoteAsset = "USDG" | "WETH";

/** Uniswap V3 fee tiers discovery looks at, in hundredths of a basis point. */
export type FeeTier = 100 | 500 | 3000 | 10000;

export interface TokenMeta {
  readonly address: Address;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
}

/** A live Uniswap V3 pool of a discovered stock. */
export interface StockPool {
  readonly address: Address;
  readonly quoteAsset: QuoteAsset;
  readonly quoteToken: Address;
  readonly fee: FeeTier;
  /** Uniswap V3 in-range liquidity (L), raw uint128. */
  readonly liquidity: bigint;
  /**
   * USD value of the pool's USDG or WETH balance. USDG counts as 1 USD; WETH
   * is priced from the deepest WETH/USDG pool. 1e6.
   */
  readonly quoteReserveUsdE6: bigint;
  /**
   * quoteReserveUsdE6 plus the pool's stock balance valued at the stock's
   * reference price: the spot price of its pool with the largest quote
   * reserve. A pool's own spot price is never used to value its own stock
   * balance, because a thin pool can sit at any price. 1e6.
   */
  readonly liquidityUsdE6: bigint;
}

/** A pool as stored between runs. Enough to read it again without rescanning the factory. */
export interface KnownPool {
  readonly address: Address;
  readonly stockToken: Address;
  readonly quoteToken: Address;
  readonly fee: FeeTier;
}

/** A known pool with its value now; null when it has no in-range liquidity or no price. 1e6. */
export interface ValuedPool extends KnownPool {
  readonly liquidityUsdE6: bigint | null;
}

export interface DiscoveredStock extends TokenMeta {
  readonly pools: readonly StockPool[];
}

/** A WETH/USDG pool, used for the ETH/USD price and the WETH hop. */
export interface UsdgWethPool {
  readonly address: Address;
  readonly fee: FeeTier;
  readonly liquidity: bigint;
  readonly usdgBalanceRaw: bigint;
}

/** Every tradable stock and pool, read at one block. */
export interface DiscoveryResult {
  readonly blockNumber: bigint;
  /** Every RPC URL that answered a read behind this result. */
  readonly rpcUrls: readonly string[];
  readonly minLiquidityUsdE6: bigint;
  readonly usdg: TokenMeta;
  readonly weth: TokenMeta;
  /** Deepest first. */
  readonly usdgWethPools: readonly UsdgWethPool[];
  readonly stocks: readonly DiscoveredStock[];
  /** Every pool of an ERC-8056 token, including the ones below the floor. */
  readonly pools: readonly ValuedPool[];
  /** What was looked at and why things were dropped. */
  readonly stats: {
    readonly erc8056Tokens: number;
    readonly droppedNoMetadata: number;
    readonly poolsBelowFloorOrDead: number;
    readonly poolsUnpriced: number;
  };
}

/** Gas and ETH price at one block. */
export interface NetworkStatus {
  readonly blockNumber: bigint;
  readonly rpcUrls: readonly string[];
  readonly gasPriceWei: bigint;
  readonly ethUsdE18: bigint;
}

/** Trading session the Wall Street price was observed in. */
export type MarketSession = "PRE_MARKET" | "REGULAR" | "AFTER_HOURS" | "CLOSED";

/** Wall Street equity quote, supplied by the caller (the API layer). */
export interface WallStQuote {
  /** USD per share, 1e18. null when no price is available. */
  readonly priceE18: bigint | null;
  /** When the price was observed, ISO 8601. */
  readonly timestampIso: string;
  readonly session: MarketSession;
  /** Where the price came from, for display. */
  readonly source: string;
}

/**
 * Required on every figure quote.ts returns. A figure without all four is not
 * returned at all.
 */
export interface Provenance {
  readonly blockNumber: bigint;
  readonly rpcUrls: readonly string[];
  readonly wallStTimestampIso: string;
  readonly session: MarketSession;
}

export type Verdict = "PROFITABLE" | "MARGINAL" | "NOT_PROFITABLE" | "UNPRICED";
