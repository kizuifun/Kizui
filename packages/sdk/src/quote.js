import { getAddress } from "viem";
import { erc8056Abi, quoterV2Abi, uniswapV3PoolAbi } from "./abis.js";
import { robinhoodChain } from "./chain.js";
import { multicallChunks } from "./client.js";
import { E18, poolPriceE18, sellAmountRaw, spotOutRaw, tokensToSharesE18 } from "./normalize.js";

/**
 * @import { Address } from "viem"
 * @import { KizuiClient } from "./client.js"
 * @import { DiscoveredStock, DiscoveryResult, FeeTier, MarketSession, Provenance, QuoteAsset, TokenMeta, UsdgWethPool, Verdict, WallStQuote } from "./types.js"
 */

/*
 * Net, not gross. Every figure here comes from a real QuoterV2 quote at the
 * size being traded, so the pool fee and price impact are already inside it;
 * gas is added on top. A raw pool price is never compared with Wall Street.
 *
 * Rounding always goes against the user: amounts received round down, costs
 * and prices paid round up.
 */

const BPS = 10_000n;
const E6 = 1_000_000n;
const E12 = 10n ** 12n;
/** @type {Set<string>} */
const SESSIONS = new Set(["PRE_MARKET", "REGULAR", "AFTER_HOURS", "CLOSED"]);

/** A required provenance field is missing or malformed; no figure is returned. */
export class ProvenanceError extends Error {
  /**
   * @param {string} field
   * @param {string} reason
   */
  constructor(field, reason) {
    super(`provenance.${field}: ${reason}`);
    this.name = "ProvenanceError";
  }
}

/** No pool KizuiRouter can execute returned a quote at this size. */
export class QuoteUnavailableError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "QuoteUnavailableError";
  }
}

/**
 * Throws ProvenanceError unless all four required fields are present and well formed.
 * @param {Partial<Provenance> | null | undefined} p
 * @returns {asserts p is Provenance}
 */
export function assertProvenance(p) {
  if (!p) throw new ProvenanceError("*", "missing");
  if (typeof p.blockNumber !== "bigint" || p.blockNumber <= 0n) throw new ProvenanceError("blockNumber", "missing");
  if (!Array.isArray(p.rpcUrls) || p.rpcUrls.length === 0 || p.rpcUrls.some((u) => typeof u !== "string" || u === "")) {
    throw new ProvenanceError("rpcUrls", "missing");
  }
  assertWallStProvenance(p.wallStTimestampIso, p.session);
}

/**
 * @param {unknown} timestampIso
 * @param {unknown} session
 */
function assertWallStProvenance(timestampIso, session) {
  if (typeof timestampIso !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(timestampIso) || Number.isNaN(Date.parse(timestampIso))) {
    throw new ProvenanceError("wallStTimestampIso", "missing or not ISO 8601");
  }
  if (typeof session !== "string" || !SESSIONS.has(session)) {
    throw new ProvenanceError("session", "missing or not a known market session");
  }
}

// ---------------------------------------------------------------------------
// Inputs and outputs
// ---------------------------------------------------------------------------

/**
 * One QuoterV2 result for one pool.
 * @typedef {object} LegQuoteInput
 * @property {Address} pool
 * @property {QuoteAsset} quoteAsset
 * @property {FeeTier} fee
 * @property {boolean} routable True only for pools KizuiRouter can execute: USDG pairs, single hop.
 * @property {bigint} amountInRaw
 * @property {bigint | null} amountOutRaw null when the quote failed.
 * @property {bigint | null} gasUnits Gas units QuoterV2 reported for the swap(s); null when the quote failed.
 * @property {bigint | null} [spotOutRaw] What the same input would return at the spot price, after pool fees: the output with no price impact.
 * @property {string | undefined} [failure]
 */

/**
 * @typedef {object} BuyEvaluationInput
 * @property {TokenMeta} stock
 * @property {bigint} usdSizeE6
 * @property {number} usdgDecimals
 * @property {LegQuoteInput[]} buys Buys of usdSize, amountOutRaw in raw stock units.
 * @property {LegQuoteInput[]} sells Sells of the winning buy's amountOutRaw, amountOutRaw in raw USDG.
 * @property {bigint | null} uiMultiplierE18 null when uiMultiplier() could not be read; the verdict is then UNPRICED.
 * @property {bigint} gasPriceWei
 * @property {bigint} ethUsdE18
 * @property {WallStQuote} wallSt
 * @property {bigint} blockNumber
 * @property {string[]} rpcUrls
 */

/**
 * @typedef {object} PoolBuyQuote
 * @property {Address} pool
 * @property {QuoteAsset} quoteAsset
 * @property {FeeTier} fee
 * @property {boolean} routable
 * @property {bigint} amountInRaw
 * @property {bigint | null} amountOutRaw
 * @property {bigint | null} sharesOutE18
 * @property {bigint | null} gasUnits
 * @property {bigint | null} gasUsdE6
 * @property {bigint | null} priceImpactBps How far this size moves the price against the trade. Already inside every net figure. null when not read.
 * @property {bigint | null} netPricePerShareE18 (usdSize + gas) per Wall Street share, 1e18.
 * @property {bigint | null} netSpreadBps Net price against Wall Street. Negative is a real discount.
 * @property {string | null} failure
 * @property {Provenance} provenance
 */

/**
 * @typedef {object} RoundTrip
 * @property {Address} sellPool
 * @property {QuoteAsset} sellQuoteAsset
 * @property {FeeTier} sellFee
 * @property {bigint} usdgBackE6
 * @property {bigint} buyGasUsdE6
 * @property {bigint} sellGasUsdE6
 * @property {bigint} roundTripUsdE6 usdgBack - usdSize - buy gas - sell gas, 1e6.
 * @property {bigint} roundTripBps
 * @property {Provenance} provenance
 */

/**
 * @typedef {object} StockBuyQuote
 * @property {TokenMeta} stock
 * @property {bigint} usdSizeE6
 * @property {Verdict} verdict
 * @property {PoolBuyQuote} best The best pool KizuiRouter can execute; the verdict is computed from it.
 * @property {PoolBuyQuote[]} pools Every pool, best net price first, failed quotes last.
 * @property {RoundTrip | null} roundTrip Selling `best.amountOutRaw` straight back; null when no sell quote succeeded.
 * @property {bigint | null} uiMultiplierE18
 * @property {bigint} gasPriceWei
 * @property {bigint} ethUsdE18
 * @property {WallStQuote} wallSt
 * @property {Provenance} provenance
 */

// ---------------------------------------------------------------------------
// Pure maths
// ---------------------------------------------------------------------------

/**
 * @param {bigint} a
 * @param {bigint} b
 * @returns {bigint}
 */
function ceilDiv(a, b) {
  if (b <= 0n) throw new RangeError("ceilDiv: divisor must be positive");
  return a <= 0n ? a / b : (a + b - 1n) / b;
}

/**
 * @param {bigint} a
 * @param {bigint} b
 * @returns {number}
 */
function cmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * gas units * gas price * ETH/USD, in USD 1e6, rounded up.
 * @param {bigint} gasUnits
 * @param {bigint} gasPriceWei
 * @param {bigint} ethUsdE18
 * @returns {bigint}
 */
function gasUsdE6(gasUnits, gasPriceWei, ethUsdE18) {
  return ceilDiv(gasUnits * gasPriceWei * ethUsdE18, 10n ** 30n);
}

/**
 * @param {bigint} amountRaw
 * @param {number} decimals
 * @returns {bigint}
 */
function rawToE18(amountRaw, decimals) {
  return decimals <= 18 ? amountRaw * 10n ** BigInt(18 - decimals) : amountRaw / 10n ** BigInt(decimals - 18);
}

/**
 * @param {bigint} raw
 * @param {number} usdgDecimals
 * @returns {bigint}
 */
function usdgRawToUsdE6(raw, usdgDecimals) {
  // 1 USDG = 1 USD. Rounds down: this is money received.
  return (raw * E6) / 10n ** BigInt(usdgDecimals);
}

/**
 * Converts a USD size to a USDG input amount, 1 USDG = 1 USD.
 * @param {bigint} usdE6
 * @param {number} usdgDecimals
 * @returns {bigint}
 */
function usdToUsdgRaw(usdE6, usdgDecimals) {
  return (usdE6 * 10n ** BigInt(usdgDecimals)) / E6;
}

/**
 * What was lost against the spot output, rounded up.
 * @param {LegQuoteInput} leg
 * @returns {bigint | null}
 */
function priceImpactBps(leg) {
  const spot = leg.spotOutRaw ?? null;
  if (spot === null || spot <= 0n || leg.amountOutRaw === null) return null;
  return leg.amountOutRaw >= spot ? 0n : ceilDiv((spot - leg.amountOutRaw) * BPS, spot);
}

/**
 * @typedef {object} RankedBuy
 * @property {LegQuoteInput} leg
 * @property {bigint | null} gasUsdE6
 * @property {bigint | null} netPricePerTokenE18 (usdSize + gas) per whole token, 1e18. Ranking key: uiMultiplier is the same for every pool of a stock.
 */

/**
 * @param {Omit<BuyEvaluationInput, "sells" | "wallSt" | "rpcUrls" | "blockNumber">} input
 * @returns {RankedBuy[]}
 */
function rankBuys(input) {
  const ranked = input.buys.map((leg) => {
    if (leg.amountOutRaw === null || leg.amountOutRaw <= 0n || leg.gasUnits === null) {
      return { leg, gasUsdE6: null, netPricePerTokenE18: null };
    }
    const gas = gasUsdE6(leg.gasUnits, input.gasPriceWei, input.ethUsdE18);
    const tokensE18 = rawToE18(leg.amountOutRaw, input.stock.decimals);
    if (tokensE18 === 0n) return { leg, gasUsdE6: gas, netPricePerTokenE18: null };
    return { leg, gasUsdE6: gas, netPricePerTokenE18: ceilDiv((input.usdSizeE6 + gas) * E12 * E18, tokensE18) };
  });
  return ranked.sort((a, b) => {
    if (a.netPricePerTokenE18 === null) return b.netPricePerTokenE18 === null ? 0 : 1;
    if (b.netPricePerTokenE18 === null) return -1;
    return cmp(a.netPricePerTokenE18, b.netPricePerTokenE18);
  });
}

const NO_ROUTE = "no pool KizuiRouter can execute returned a quote at this size";

/**
 * @param {RankedBuy} r
 * @returns {boolean}
 */
const isExecutable = (r) => r.leg.routable && r.netPricePerTokenE18 !== null;

/**
 * The routable buy with the lowest net price, or throws.
 * @param {RankedBuy[]} ranked
 * @returns {RankedBuy}
 */
function pickBest(ranked) {
  const best = ranked.find(isExecutable);
  if (!best) throw new QuoteUnavailableError(NO_ROUTE);
  return best;
}

/**
 * Turns real quotes into net figures, ranks the pools and decides the verdict.
 * Pure: no network. Throws ProvenanceError if any required field is missing.
 * @param {BuyEvaluationInput} input
 * @returns {StockBuyQuote}
 */
export function evaluateBuy(input) {
  const provenance = {
    blockNumber: input.blockNumber,
    rpcUrls: input.rpcUrls,
    wallStTimestampIso: input.wallSt?.timestampIso,
    session: input.wallSt?.session,
  };
  assertProvenance(provenance);
  if (input.usdSizeE6 <= 0n) throw new RangeError("evaluateBuy: usdSizeE6 must be positive");
  if (input.gasPriceWei < 0n) throw new RangeError("evaluateBuy: gasPriceWei must not be negative");
  if (input.ethUsdE18 <= 0n) throw new RangeError("evaluateBuy: ethUsdE18 must be positive");

  const ui = input.uiMultiplierE18 !== null && input.uiMultiplierE18 > 0n ? input.uiMultiplierE18 : null;
  const wallPrice = input.wallSt.priceE18 !== null && input.wallSt.priceE18 > 0n ? input.wallSt.priceE18 : null;

  const ranked = rankBuys(input);
  const bestRanked = pickBest(ranked);

  const pools = ranked.map((r) => {
    const sharesOutE18 =
      ui !== null && r.leg.amountOutRaw !== null && r.leg.amountOutRaw > 0n
        ? tokensToSharesE18(r.leg.amountOutRaw, input.stock.decimals, ui)
        : null;
    const netPricePerShareE18 =
      sharesOutE18 !== null && sharesOutE18 > 0n && r.gasUsdE6 !== null
        ? ceilDiv((input.usdSizeE6 + r.gasUsdE6) * E12 * E18, sharesOutE18)
        : null;
    // Rounded up, so a price just above Wall Street is never shown as level with it.
    const netSpreadBps =
      netPricePerShareE18 !== null && wallPrice !== null ? ceilDiv((netPricePerShareE18 - wallPrice) * BPS, wallPrice) : null;
    return {
      pool: r.leg.pool,
      quoteAsset: r.leg.quoteAsset,
      fee: r.leg.fee,
      routable: r.leg.routable,
      amountInRaw: r.leg.amountInRaw,
      amountOutRaw: r.leg.amountOutRaw,
      sharesOutE18,
      gasUnits: r.leg.gasUnits,
      gasUsdE6: r.gasUsdE6,
      priceImpactBps: priceImpactBps(r.leg),
      netPricePerShareE18,
      netSpreadBps,
      failure: r.leg.failure ?? (r.leg.amountOutRaw === null ? "quote failed" : null),
      provenance,
    };
  });
  const best = pools[ranked.indexOf(bestRanked)];

  // Round trip: sell what the best buy delivers, through the best sell pool.
  const bestOut = bestRanked.leg.amountOutRaw;
  for (const s of input.sells) {
    if (s.amountInRaw !== bestOut) {
      throw new RangeError("evaluateBuy: every sell must be quoted for the best buy's amountOutRaw");
    }
  }
  let roundTrip = null;
  for (const s of input.sells) {
    if (!s.routable || s.amountOutRaw === null || s.gasUnits === null) continue;
    const usdgBackE6 = usdgRawToUsdE6(s.amountOutRaw, input.usdgDecimals);
    const sellGasUsdE6 = gasUsdE6(s.gasUnits, input.gasPriceWei, input.ethUsdE18);
    const buyGasUsdE6 = bestRanked.gasUsdE6;
    const roundTripUsdE6 = usdgBackE6 - input.usdSizeE6 - buyGasUsdE6 - sellGasUsdE6;
    if (roundTrip === null || roundTripUsdE6 > roundTrip.roundTripUsdE6) {
      roundTrip = {
        sellPool: s.pool,
        sellQuoteAsset: s.quoteAsset,
        sellFee: s.fee,
        usdgBackE6,
        buyGasUsdE6,
        sellGasUsdE6,
        roundTripUsdE6,
        roundTripBps: (roundTripUsdE6 * BPS) / input.usdSizeE6,
        provenance,
      };
    }
  }

  return {
    stock: input.stock,
    usdSizeE6: input.usdSizeE6,
    verdict: decideVerdict(wallPrice, ui, best.netSpreadBps, roundTrip),
    best,
    pools,
    roundTrip,
    uiMultiplierE18: ui,
    gasPriceWei: input.gasPriceWei,
    ethUsdE18: input.ethUsdE18,
    wallSt: input.wallSt,
    provenance,
  };
}

/**
 * Only ever looks at net figures.
 * @param {bigint | null} wallPrice
 * @param {bigint | null} ui
 * @param {bigint | null} netSpreadBps
 * @param {RoundTrip | null} roundTrip
 * @returns {Verdict}
 */
function decideVerdict(wallPrice, ui, netSpreadBps, roundTrip) {
  if (wallPrice === null || ui === null || netSpreadBps === null) return "UNPRICED";
  if (netSpreadBps >= 0n) return "NOT_PROFITABLE";
  // A discount you cannot exit at a profit is not a profit.
  return roundTrip !== null && roundTrip.roundTripUsdE6 > 0n ? "PROFITABLE" : "MARGINAL";
}

/**
 * The on-chain floor for KizuiRouter's minAmountOut, from the net quote the
 * user was shown: quotedOut * (10000 - slippageBps) / 10000, rounded down,
 * so it never exceeds the quoted output.
 * @param {object} quoted
 * @param {bigint | null} quoted.amountOutRaw
 * @param {Provenance} quoted.provenance
 * @param {bigint} slippageBps
 * @returns {{ minAmountOutRaw:bigint, slippageBps:bigint, provenance:Provenance }}
 */
export function minAmountOut(quoted, slippageBps) {
  assertProvenance(quoted?.provenance);
  if (quoted.amountOutRaw === null || quoted.amountOutRaw <= 0n) {
    throw new QuoteUnavailableError("minAmountOut: the quote has no output");
  }
  if (slippageBps < 0n || slippageBps >= BPS) throw new RangeError("minAmountOut: slippageBps must be in [0, 10000)");
  const floor = (quoted.amountOutRaw * (BPS - slippageBps)) / BPS;
  if (floor === 0n) throw new QuoteUnavailableError("minAmountOut: floor rounds to zero");
  return { minAmountOutRaw: floor, slippageBps, provenance: quoted.provenance };
}

// ---------------------------------------------------------------------------
// Selling
// ---------------------------------------------------------------------------

/**
 * One pool's answer to a sell, after fee, price impact and gas.
 * @typedef {object} PoolSellQuote
 * @property {Address} pool
 * @property {QuoteAsset} quoteAsset
 * @property {FeeTier} fee
 * @property {boolean} routable
 * @property {bigint} amountInRaw
 * @property {bigint | null} amountOutRaw
 * @property {bigint | null} gasUnits
 * @property {bigint | null} gasUsdE6
 * @property {bigint | null} priceImpactBps How far this size moves the price against the trade. Already inside every net figure. null when not read.
 * @property {bigint | null} netPricePerShareE18 (USDG received - gas) per Wall Street share, 1e18.
 * @property {bigint | null} netSpreadBps Net price against Wall Street. For a sell, positive is the good side.
 * @property {string | null} failure
 * @property {Provenance} provenance
 */

/**
 * @typedef {object} StockSellQuote
 * @property {TokenMeta} stock
 * @property {bigint} usdSizeE6
 * @property {bigint} sharesInE18 Wall Street shares being sold: usdSize at the Wall Street price.
 * @property {PoolSellQuote} best
 * @property {PoolSellQuote[]} pools Every pool, highest net price first, failed quotes last.
 * @property {bigint} uiMultiplierE18
 * @property {bigint} gasPriceWei
 * @property {bigint} ethUsdE18
 * @property {WallStQuote} wallSt
 * @property {Provenance} provenance
 */

/**
 * @typedef {object} SellEvaluationInput
 * @property {TokenMeta} stock
 * @property {bigint} usdSizeE6
 * @property {number} usdgDecimals
 * @property {LegQuoteInput[]} sells Sells of the same amount, amountOutRaw in raw USDG.
 * @property {bigint} uiMultiplierE18
 * @property {bigint} gasPriceWei
 * @property {bigint} ethUsdE18
 * @property {WallStQuote} wallSt
 * @property {bigint} blockNumber
 * @property {string[]} rpcUrls
 */

/**
 * Division rounded toward minus infinity, for figures that can be negative.
 * @param {bigint} a
 * @param {bigint} b
 * @returns {bigint}
 */
function floorDiv(a, b) {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

/**
 * Turns real sell quotes into net figures and ranks the pools. Pure: no network.
 * @param {SellEvaluationInput} input
 * @returns {StockSellQuote}
 */
export function evaluateSell(input) {
  const provenance = {
    blockNumber: input.blockNumber,
    rpcUrls: input.rpcUrls,
    wallStTimestampIso: input.wallSt?.timestampIso,
    session: input.wallSt?.session,
  };
  assertProvenance(provenance);
  const wallPrice = input.wallSt.priceE18;
  if (wallPrice === null || wallPrice <= 0n) throw new QuoteUnavailableError("evaluateSell: no Wall Street price");
  const amountInRaw = input.sells[0]?.amountInRaw;
  if (amountInRaw === undefined) throw new QuoteUnavailableError("evaluateSell: no pools");
  if (input.sells.some((s) => s.amountInRaw !== amountInRaw)) {
    throw new RangeError("evaluateSell: every sell must be quoted for the same amount");
  }
  const sharesInE18 = tokensToSharesE18(amountInRaw, input.stock.decimals, input.uiMultiplierE18);
  if (sharesInE18 <= 0n) throw new QuoteUnavailableError("evaluateSell: size rounds to zero shares");

  const pools = input.sells.map((leg) => {
    const gas = leg.gasUnits === null ? null : gasUsdE6(leg.gasUnits, input.gasPriceWei, input.ethUsdE18);
    // Gas can exceed a dust output. That is a negative price, not a missing one.
    const proceedsE6 =
      leg.amountOutRaw === null || gas === null ? null : usdgRawToUsdE6(leg.amountOutRaw, input.usdgDecimals) - gas;
    const netPricePerShareE18 = proceedsE6 === null ? null : floorDiv(proceedsE6 * E12 * E18, sharesInE18);
    return {
      pool: leg.pool,
      quoteAsset: leg.quoteAsset,
      fee: leg.fee,
      routable: leg.routable,
      amountInRaw,
      amountOutRaw: leg.amountOutRaw,
      gasUnits: leg.gasUnits,
      gasUsdE6: gas,
      priceImpactBps: priceImpactBps(leg),
      netPricePerShareE18,
      netSpreadBps: netPricePerShareE18 === null ? null : floorDiv((netPricePerShareE18 - wallPrice) * BPS, wallPrice),
      failure: leg.failure ?? (leg.amountOutRaw === null ? "quote failed" : null),
      provenance,
    };
  });
  pools.sort((a, b) => {
    if (a.netPricePerShareE18 === null) return b.netPricePerShareE18 === null ? 0 : 1;
    if (b.netPricePerShareE18 === null) return -1;
    return cmp(b.netPricePerShareE18, a.netPricePerShareE18);
  });
  const best = pools.find((p) => p.routable && p.netPricePerShareE18 !== null);
  if (!best) throw new QuoteUnavailableError(NO_ROUTE);
  return {
    stock: input.stock,
    usdSizeE6: input.usdSizeE6,
    sharesInE18,
    best,
    pools,
    uiMultiplierE18: input.uiMultiplierE18,
    gasPriceWei: input.gasPriceWei,
    ethUsdE18: input.ethUsdE18,
    wallSt: input.wallSt,
    provenance,
  };
}

/**
 * The KizuiRouter call that executes a quoted pool, arguments in ABI order.
 * @typedef {object} RouterCall
 * @property {"buyStock" | "sellStock"} functionName
 * @property {[stock:Address, fee:FeeTier, amountIn:bigint, minAmountOut:bigint, deadline:bigint]} args
 */

/**
 * null when KizuiRouter cannot execute the pool or it returned no quote.
 * @param {"buy" | "sell"} side
 * @param {Address} stock
 * @param {PoolBuyQuote | PoolSellQuote} quoted
 * @param {bigint} slippageBps
 * @param {bigint} deadline
 * @returns {RouterCall | null}
 */
export function routerCall(side, stock, quoted, slippageBps, deadline) {
  if (!quoted.routable || quoted.amountOutRaw === null || quoted.amountOutRaw <= 0n) return null;
  const { minAmountOutRaw } = minAmountOut(quoted, slippageBps);
  return {
    functionName: side === "buy" ? "buyStock" : "sellStock",
    args: [stock, quoted.fee, quoted.amountInRaw, minAmountOutRaw, deadline],
  };
}

// ---------------------------------------------------------------------------
// Network: gather real quotes at one block, then evaluate
// ---------------------------------------------------------------------------

/**
 * @typedef {object} QuoteBuyArgs
 * @property {KizuiClient} client
 * @property {DiscoveryResult} discovery
 * @property {Address} stock
 * @property {bigint} usdSizeE6
 * @property {WallStQuote} wallSt
 */

/**
 * @typedef {object} QuoteBuysArgs
 * @property {KizuiClient} client
 * @property {DiscoveryResult} discovery
 * @property {Array<{ stock:Address, wallSt:WallStQuote }>} items
 * @property {bigint} usdSizeE6
 * @property {boolean} compareWeth Also quote WETH pools through a real USDG -> WETH hop, for comparison. They never change the verdict, because KizuiRouter cannot execute them.
 * @property {boolean} [priceImpact] Also read each pool's spot price, to report price impact.
 */

/**
 * @typedef {object} BuyQuotes
 * @property {StockBuyQuote[]} quotes
 * @property {Array<{ stock:TokenMeta, reason:string }>} failures Stocks no pool could quote, and why.
 * @property {bigint} blockNumber
 * @property {string[]} rpcUrls
 * @property {bigint} gasPriceWei
 * @property {bigint} ethUsdE18
 */

/**
 * @typedef {object} QuoterCall
 * @property {Address} tokenIn
 * @property {Address} tokenOut
 * @property {bigint} amountIn
 * @property {FeeTier} fee
 */

/**
 * @typedef {object} QuoterResult
 * @property {bigint | null} out
 * @property {bigint | null} gas
 * @property {string | undefined} [failure]
 */

/**
 * @typedef {object} Hop
 * @property {bigint} out
 * @property {bigint} gas
 * @property {UsdgWethPool} pool
 */

/**
 * Everything one quoting run reads at a single block. `spotOf` lists the stocks whose pools' spot prices are wanted.
 * @param {KizuiClient} client
 * @param {DiscoveryResult} discovery
 * @param {Address[]} stocks
 * @param {DiscoveredStock[]} spotOf
 */
async function openRun(client, discovery, stocks, spotOf) {
  const session = client.session();
  const pc = session.publicClient;
  const blockNumber = await pc.getBlockNumber({ cacheTime: 0 });
  const gasPriceWei = await pc.getGasPrice();
  const ethPool = discovery.usdgWethPools[0];
  if (!ethPool) throw new QuoteUnavailableError("no WETH/USDG pool to price gas");
  const { usdg, weth } = discovery;

  const spotPools = spotOf.length === 0 ? [] : [...discovery.usdgWethPools, ...spotOf.flatMap((s) => s.pools)].map((p) => p.address);
  const [slot0, ...rest] = await multicallChunks(
    pc,
    [
      { address: ethPool.address, abi: uniswapV3PoolAbi, functionName: "slot0" },
      ...stocks.map((address) => ({ address, abi: erc8056Abi, functionName: "uiMultiplier" })),
      ...spotPools.map((address) => ({ address, abi: uniswapV3PoolAbi, functionName: "slot0" })),
    ],
    blockNumber,
    500,
    1,
  );
  const multipliers = rest.slice(0, stocks.length);
  const sqrtPrices = new Map();
  rest.slice(stocks.length).forEach((r, i) => {
    const sqrtPriceX96 = r.status === "success" ? r.result[0] : 0n;
    if (sqrtPriceX96 > 0n) sqrtPrices.set(spotPools[i], sqrtPriceX96);
  });
  /** null in, or a pool whose spot price was not read, gives null out. */
  const atSpot = (pool, tokenIn, tokenOut, amountIn) => {
    const sqrtPriceX96 = sqrtPrices.get(pool.address);
    if (amountIn === null || sqrtPriceX96 === undefined) return null;
    return spotOutRaw(amountIn, pool.fee, sqrtPriceX96, BigInt(tokenIn) < BigInt(tokenOut));
  };
  if (slot0.status !== "success") throw new QuoteUnavailableError("the WETH/USDG pool could not be read to price gas");
  const ethUsdE18 = poolPriceE18({
    sqrtPriceX96: slot0.result[0],
    baseIsToken0: BigInt(weth.address) < BigInt(usdg.address),
    baseDecimals: weth.decimals,
    quoteDecimals: usdg.decimals,
  });

  const quote = async (calls) => {
    if (calls.length === 0) return [];
    const res = await multicallChunks(
      pc,
      calls.map((c) => ({
        address: getAddress(robinhoodChain.quoterV2),
        abi: quoterV2Abi,
        functionName: "quoteExactInputSingle",
        args: [{ tokenIn: c.tokenIn, tokenOut: c.tokenOut, amountIn: c.amountIn, fee: c.fee, sqrtPriceLimitX96: 0n }],
      })),
      blockNumber,
      50,
      3,
    );
    return res.map((r) =>
      r.status === "success"
        ? { out: r.result[0], gas: r.result[3] }
        : { out: null, gas: null, failure: r.error.message.split("\n")[0] },
    );
  };

  /** Best USDG/WETH hop for each input amount; null where none could quote. */
  const bestHops = async (tokenIn, tokenOut, amounts) => {
    const hopPools = discovery.usdgWethPools;
    const res = await quote(amounts.flatMap((amountIn) => hopPools.map((p) => ({ tokenIn, tokenOut, amountIn, fee: p.fee }))));
    return amounts.map((_, i) => {
      let best = null;
      hopPools.forEach((pool, k) => {
        const r = res[i * hopPools.length + k];
        if (r.out !== null && r.gas !== null && (!best || r.out > best.out)) best = { out: r.out, gas: r.gas, pool };
      });
      return best;
    });
  };

  return {
    blockNumber,
    gasPriceWei,
    ethUsdE18,
    /** null when uiMultiplier() could not be read; never assumed to be 1. */
    uiMultipliers: multipliers.map((r) => (r.status === "success" && r.result > 0n ? r.result : null)),
    rpcUrls: () => session.answeredBy(),
    atSpot,
    quote,
    bestHops,
  };
}

/** @typedef {Awaited<ReturnType<typeof openRun>>} Run */

/**
 * @typedef {object} SellRequest
 * @property {DiscoveredStock} stock
 * @property {bigint} amountInRaw
 * @property {boolean} withWeth
 */

/**
 * Real sell quotes for each request through its USDG pools and, if asked, its WETH pools.
 * @param {Run} run
 * @param {DiscoveryResult} discovery
 * @param {SellRequest[]} requests
 * @returns {Promise<LegQuoteInput[][]>}
 */
async function quoteSellLegs(run, discovery, requests) {
  const usdg = discovery.usdg.address;
  const weth = discovery.weth.address;
  const jobs = requests.flatMap((request, owner) =>
    request.stock.pools.filter((p) => request.withWeth || p.quoteAsset === "USDG").map((pool) => ({ owner, pool, request })),
  );
  const first = await run.quote(
    jobs.map((j) => ({
      tokenIn: j.request.stock.address,
      tokenOut: j.pool.quoteAsset === "USDG" ? usdg : weth,
      amountIn: j.request.amountInRaw,
      fee: j.pool.fee,
    })),
  );
  const viaWeth = jobs.flatMap((j, i) => (j.pool.quoteAsset === "WETH" && first[i].out !== null ? [i] : []));
  const hops = await run.bestHops(weth, usdg, viaWeth.map((i) => first[i].out));
  const hopOf = new Map(viaWeth.map((i, k) => [i, hops[k]]));

  const legs = requests.map(() => []);
  jobs.forEach((j, i) => {
    const r = first[i];
    const base = { pool: j.pool.address, quoteAsset: j.pool.quoteAsset, fee: j.pool.fee, amountInRaw: j.request.amountInRaw };
    if (j.pool.quoteAsset === "USDG") {
      const spot = run.atSpot(j.pool, j.request.stock.address, usdg, j.request.amountInRaw);
      legs[j.owner].push({ ...base, routable: true, amountOutRaw: r.out, gasUnits: r.gas, spotOutRaw: spot, failure: r.failure });
      return;
    }
    const hop = hopOf.get(i) ?? null;
    legs[j.owner].push({
      ...base,
      routable: false,
      amountOutRaw: hop ? hop.out : null,
      gasUnits: hop && r.gas !== null ? hop.gas + r.gas : null,
      // Over both hops, like the output.
      spotOutRaw: hop && run.atSpot(hop.pool, weth, usdg, run.atSpot(j.pool, j.request.stock.address, weth, j.request.amountInRaw)),
      failure: r.failure ?? (hop ? undefined : "WETH -> USDG hop failed"),
    });
  });
  return legs;
}

/**
 * Real buy quotes of `usdgIn` for each stock.
 * @param {Run} run
 * @param {DiscoveryResult} discovery
 * @param {DiscoveredStock[]} stocks
 * @param {bigint} usdgIn
 * @param {boolean} withWeth
 * @returns {Promise<LegQuoteInput[][]>}
 */
async function quoteBuyLegs(run, discovery, stocks, usdgIn, withWeth) {
  const usdg = discovery.usdg.address;
  const weth = discovery.weth.address;
  const jobs = stocks.flatMap((stock, owner) =>
    stock.pools.filter((p) => withWeth || p.quoteAsset === "USDG").map((pool) => ({ owner, pool, stock })),
  );
  const hop = jobs.some((j) => j.pool.quoteAsset === "WETH") ? (await run.bestHops(usdg, weth, [usdgIn]))[0] : null;
  const quotable = jobs.filter((j) => j.pool.quoteAsset === "USDG" || hop);
  const results = await run.quote(
    quotable.map((j) => ({
      tokenIn: j.pool.quoteAsset === "USDG" ? usdg : weth,
      tokenOut: j.stock.address,
      amountIn: j.pool.quoteAsset === "USDG" ? usdgIn : hop.out,
      fee: j.pool.fee,
    })),
  );
  const resultOf = new Map(quotable.map((j, i) => [j, results[i]]));

  const legs = stocks.map(() => []);
  for (const j of jobs) {
    const r = resultOf.get(j);
    const throughWeth = j.pool.quoteAsset === "WETH";
    const hopGas = throughWeth && hop ? hop.gas : 0n;
    const spotIn = throughWeth ? hop && run.atSpot(hop.pool, usdg, weth, usdgIn) : usdgIn;
    legs[j.owner].push({
      pool: j.pool.address,
      quoteAsset: j.pool.quoteAsset,
      fee: j.pool.fee,
      routable: j.pool.quoteAsset === "USDG",
      amountInRaw: usdgIn,
      amountOutRaw: r?.out ?? null,
      gasUnits: r && r.gas !== null ? r.gas + hopGas : null,
      // Over both hops, like the output.
      spotOutRaw: run.atSpot(j.pool, throughWeth ? weth : usdg, j.stock.address, spotIn),
      failure: r ? r.failure : "USDG -> WETH hop failed",
    });
  }
  return legs;
}

/**
 * @param {DiscoveredStock} s
 * @returns {TokenMeta}
 */
const metaOf = (s) => ({ address: s.address, symbol: s.symbol, name: s.name, decimals: s.decimals });

/**
 * Quotes a buy of `usdSizeE6` for many stocks at one block, plus the round
 * trip of each, and returns the net figures and verdicts. The quotes are
 * batched, so this costs a few RPC requests rather than several per stock.
 * @param {QuoteBuysArgs} args
 * @returns {Promise<BuyQuotes>}
 */
export async function quoteBuys(args) {
  const { client, discovery, items, usdSizeE6, compareWeth } = args;
  // Provenance that does not depend on the chain is checked before any read.
  for (const i of items) assertWallStProvenance(i.wallSt?.timestampIso, i.wallSt?.session);
  if (usdSizeE6 <= 0n) throw new RangeError("quoteBuys: usdSizeE6 must be positive");
  const stocks = items.map((i) => findStock(discovery, i.stock));
  const usdgDecimals = discovery.usdg.decimals;
  const run = await openRun(client, discovery, stocks.map((s) => s.address), args.priceImpact ? stocks : []);

  const buys = await quoteBuyLegs(run, discovery, stocks, usdToUsdgRaw(usdSizeE6, usdgDecimals), compareWeth);

  // Sell back what each stock's best routable buy delivers.
  const bestOut = stocks.map((stock, i) => {
    const ranked = rankBuys({
      stock,
      usdSizeE6,
      usdgDecimals,
      buys: buys[i],
      uiMultiplierE18: run.uiMultipliers[i],
      gasPriceWei: run.gasPriceWei,
      ethUsdE18: run.ethUsdE18,
    });
    return ranked.find(isExecutable)?.leg.amountOutRaw ?? null;
  });
  const sellers = stocks.flatMap((_, i) => (bestOut[i] === null ? [] : [i]));
  const sold = await quoteSellLegs(
    run,
    discovery,
    sellers.map((i) => ({ stock: stocks[i], amountInRaw: bestOut[i], withWeth: compareWeth })),
  );
  const sellsOf = new Map(sellers.map((i, k) => [i, sold[k]]));

  const rpcUrls = run.rpcUrls();
  const quotes = [];
  const failures = [];
  stocks.forEach((s, i) => {
    if (bestOut[i] === null) {
      failures.push({ stock: metaOf(s), reason: NO_ROUTE });
      return;
    }
    quotes.push(
      evaluateBuy({
        stock: metaOf(s),
        usdSizeE6,
        usdgDecimals,
        buys: buys[i],
        sells: sellsOf.get(i),
        uiMultiplierE18: run.uiMultipliers[i],
        gasPriceWei: run.gasPriceWei,
        ethUsdE18: run.ethUsdE18,
        wallSt: items[i].wallSt,
        blockNumber: run.blockNumber,
        rpcUrls,
      }),
    );
  });
  return { quotes, failures, blockNumber: run.blockNumber, rpcUrls, gasPriceWei: run.gasPriceWei, ethUsdE18: run.ethUsdE18 };
}

/**
 * Quotes a buy of `usdSizeE6` of `stock` through every live pool at one
 * block, plus the round trip, and returns the net figures and the verdict.
 *
 * USDG pools are what KizuiRouter executes. WETH pools are quoted through a
 * real USDG -> WETH hop as well, for comparison, and marked not routable.
 * @param {QuoteBuyArgs} args
 * @returns {Promise<StockBuyQuote>}
 */
export async function quoteBuy(args) {
  const { client, discovery, usdSizeE6, stock, wallSt } = args;
  const { quotes, failures } = await quoteBuys({ client, discovery, usdSizeE6, items: [{ stock, wallSt }], compareWeth: true, priceImpact: true });
  const quote = quotes[0];
  if (!quote) throw new QuoteUnavailableError(failures[0]?.reason ?? NO_ROUTE);
  return quote;
}

/**
 * Quotes a sell of `usdSizeE6` worth of `stock`, at the Wall Street price, through every live pool.
 * @param {QuoteBuyArgs} args
 * @returns {Promise<StockSellQuote>}
 */
export async function quoteSell(args) {
  const { client, discovery, usdSizeE6, wallSt } = args;
  assertWallStProvenance(wallSt?.timestampIso, wallSt?.session);
  if (wallSt.priceE18 === null || wallSt.priceE18 <= 0n) {
    throw new QuoteUnavailableError("a sell is sized at the Wall Street price, which is unavailable");
  }
  const stock = findStock(discovery, args.stock);
  const run = await openRun(client, discovery, [stock.address], [stock]);
  const uiMultiplierE18 = run.uiMultipliers[0] ?? null;
  if (uiMultiplierE18 === null) throw new QuoteUnavailableError("uiMultiplier() could not be read");
  const amountInRaw = sellAmountRaw(usdSizeE6, wallSt.priceE18, uiMultiplierE18, stock.decimals);
  if (amountInRaw === 0n) throw new QuoteUnavailableError("the size rounds to zero tokens");
  const [sells] = await quoteSellLegs(run, discovery, [{ stock, amountInRaw, withWeth: true }]);
  return evaluateSell({
    stock: metaOf(stock),
    usdSizeE6,
    usdgDecimals: discovery.usdg.decimals,
    sells: sells,
    uiMultiplierE18,
    gasPriceWei: run.gasPriceWei,
    ethUsdE18: run.ethUsdE18,
    wallSt,
    blockNumber: run.blockNumber,
    rpcUrls: run.rpcUrls(),
  });
}

/**
 * @param {DiscoveryResult} discovery
 * @param {Address} address
 * @returns {DiscoveredStock}
 */
function findStock(discovery, address) {
  const stockAddr = getAddress(address);
  const stock = discovery.stocks.find((s) => s.address === stockAddr);
  if (!stock) throw new QuoteUnavailableError(`${stockAddr} is not in the discovered set`);
  return stock;
}
