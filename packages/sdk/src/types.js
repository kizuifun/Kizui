/** @import { Address } from "viem" */

/*
 * Fixed-point conventions used everywhere in the SDK:
 *   - prices and multipliers: bigint, 1e18 = 1.0           (suffix E18)
 *   - USD amounts:            bigint, 1e6 = 1 USD          (suffix E6)
 *   - token amounts:          bigint, raw smallest units   (suffix Raw)
 *   - basis points:           bigint, 10000 = 100 percent  (suffix Bps)
 * No number, float or parseFloat touches a price, a quote or a decision.
 */

/**
 * Which quote token a pool pairs the stock with.
 * @typedef {"USDG" | "WETH"} QuoteAsset
 */

/**
 * Uniswap V3 fee tiers discovery looks at, in hundredths of a basis point.
 * @typedef {100 | 500 | 3000 | 10000} FeeTier
 */

/**
 * @typedef {object} TokenMeta
 * @property {Address} address
 * @property {string} symbol
 * @property {string} name
 * @property {number} decimals
 */

/**
 * A live Uniswap V3 pool of a discovered stock.
 * @typedef {object} StockPool
 * @property {Address} address
 * @property {QuoteAsset} quoteAsset
 * @property {Address} quoteToken
 * @property {FeeTier} fee
 * @property {bigint} liquidity Uniswap V3 in-range liquidity (L), raw uint128.
 * @property {bigint} quoteReserveUsdE6 USD value of the pool's USDG or WETH balance. USDG counts as 1 USD; WETH is priced from the deepest WETH/USDG pool. 1e6.
 * @property {bigint} liquidityUsdE6 quoteReserveUsdE6 plus the pool's stock balance valued at the stock's reference price: the spot price of its pool with the largest quote reserve. A pool's own spot price is never used to value its own stock balance, because a thin pool can sit at any price. 1e6.
 */

/**
 * A pool as stored between runs. Enough to read it again without rescanning the factory.
 * @typedef {object} KnownPool
 * @property {Address} address
 * @property {Address} stockToken
 * @property {Address} quoteToken
 * @property {FeeTier} fee
 */

/**
 * A known pool with its value now; null when it has no in-range liquidity or no price. 1e6.
 * @typedef {object} ValuedPool
 * @property {Address} address
 * @property {Address} stockToken
 * @property {Address} quoteToken
 * @property {FeeTier} fee
 * @property {bigint | null} liquidityUsdE6
 */

/**
 * @typedef {object} DiscoveredStock
 * @property {Address} address
 * @property {string} symbol
 * @property {string} name
 * @property {number} decimals
 * @property {StockPool[]} pools
 */

/**
 * A WETH/USDG pool, used for the ETH/USD price and the WETH hop.
 * @typedef {object} UsdgWethPool
 * @property {Address} address
 * @property {FeeTier} fee
 * @property {bigint} liquidity
 * @property {bigint} usdgBalanceRaw
 */

/**
 * Every tradable stock and pool, read at one block.
 * @typedef {object} DiscoveryResult
 * @property {bigint} blockNumber
 * @property {string[]} rpcUrls Every RPC URL that answered a read behind this result.
 * @property {bigint} minLiquidityUsdE6
 * @property {TokenMeta} usdg
 * @property {TokenMeta} weth
 * @property {UsdgWethPool[]} usdgWethPools Deepest first.
 * @property {DiscoveredStock[]} stocks
 * @property {ValuedPool[]} pools Every pool of an ERC-8056 token, including the ones below the floor.
 * @property {{ erc8056Tokens:number, droppedNoMetadata:number, poolsBelowFloorOrDead:number, poolsUnpriced:number }} stats What was looked at and why things were dropped.
 */

/**
 * Gas and ETH price at one block.
 * @typedef {object} NetworkStatus
 * @property {bigint} blockNumber
 * @property {string[]} rpcUrls
 * @property {bigint} gasPriceWei
 * @property {bigint} ethUsdE18
 */

/**
 * Trading session the Wall Street price was observed in.
 * @typedef {"PRE_MARKET" | "REGULAR" | "AFTER_HOURS" | "CLOSED"} MarketSession
 */

/**
 * Wall Street equity quote, supplied by the caller (the API layer).
 * @typedef {object} WallStQuote
 * @property {bigint | null} priceE18 USD per share, 1e18. null when no price is available.
 * @property {string} timestampIso When the price was observed, ISO 8601.
 * @property {MarketSession} session
 * @property {string} source Where the price came from, for display.
 */

/**
 * Required on every figure quote.js returns. A figure without all four is not returned at all.
 * @typedef {object} Provenance
 * @property {bigint} blockNumber
 * @property {string[]} rpcUrls
 * @property {string} wallStTimestampIso
 * @property {MarketSession} session
 */

/** @typedef {"PROFITABLE" | "MARGINAL" | "NOT_PROFITABLE" | "UNPRICED"} Verdict */
