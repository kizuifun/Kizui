import { erc8056Abi } from "./abis.js";

/**
 * @import { Address } from "viem"
 * @import { KizuiClient } from "./client.js"
 * @import { FeeTier } from "./types.js"
 */

/** 1.0 in 18-decimal fixed point. */
export const E18 = 10n ** 18n;

/**
 * Robinhood Chain equity tokens accrue dividends by raising uiMultiplier().
 * One token unit represents uiMultiplier / 1e18 Wall Street shares, so a
 * price per token unit must be divided by the multiplier to get a price per
 * share:
 *
 *   effectiveSharePrice = rawPoolPrice * 1e18 / uiMultiplier
 *
 * Both arguments and the result are 1e18 fixed point. Rounds down.
 * @param {bigint} rawPoolPriceE18
 * @param {bigint} uiMultiplierE18
 * @returns {bigint}
 */
export function effectiveSharePrice(rawPoolPriceE18, uiMultiplierE18) {
  if (uiMultiplierE18 <= 0n) throw new RangeError("effectiveSharePrice: uiMultiplier must be positive");
  if (rawPoolPriceE18 < 0n) throw new RangeError("effectiveSharePrice: price must not be negative");
  return (rawPoolPriceE18 * E18) / uiMultiplierE18;
}

/**
 * Converts a raw token amount to Wall Street shares in 1e18 fixed point:
 * shares = tokens * uiMultiplier / 1e18. Rounds down.
 * @param {bigint} amountRaw
 * @param {number} decimals
 * @param {bigint} uiMultiplierE18
 * @returns {bigint}
 */
export function tokensToSharesE18(amountRaw, decimals, uiMultiplierE18) {
  if (uiMultiplierE18 <= 0n) throw new RangeError("tokensToSharesE18: uiMultiplier must be positive");
  if (amountRaw < 0n) throw new RangeError("tokensToSharesE18: amount must not be negative");
  const tokensE18 = decimals <= 18 ? amountRaw * 10n ** BigInt(18 - decimals) : amountRaw / 10n ** BigInt(decimals - 18);
  return (tokensE18 * uiMultiplierE18) / E18;
}

/**
 * Raw token units worth `usdSizeE6` at the Wall Street price. Rounds down.
 * A sell is sized this way because a pool price would size it by the very
 * figure being judged.
 * @param {bigint} usdSizeE6
 * @param {bigint} wallPriceE18
 * @param {bigint} uiMultiplierE18
 * @param {number} decimals
 * @returns {bigint}
 */
export function sellAmountRaw(usdSizeE6, wallPriceE18, uiMultiplierE18, decimals) {
  if (usdSizeE6 <= 0n || wallPriceE18 <= 0n || uiMultiplierE18 <= 0n) {
    throw new RangeError("sellAmountRaw: size, price and multiplier must be positive");
  }
  return (usdSizeE6 * 10n ** 12n * E18 * 10n ** BigInt(decimals)) / (wallPriceE18 * uiMultiplierE18);
}

const Q192 = 2n ** 192n;

/**
 * Spot price of one whole `base` token in whole `quote` tokens, 1e18, from a
 * Uniswap V3 sqrtPriceX96. This is the raw (gross) pool price: no fee, no
 * price impact. It is used for liquidity valuation only, never for a verdict.
 * Rounds down.
 * @param {object} args
 * @param {bigint} args.sqrtPriceX96
 * @param {boolean} args.baseIsToken0
 * @param {number} args.baseDecimals
 * @param {number} args.quoteDecimals
 * @returns {bigint}
 */
export function poolPriceE18(args) {
  const { sqrtPriceX96, baseIsToken0, baseDecimals, quoteDecimals } = args;
  if (sqrtPriceX96 <= 0n) throw new RangeError("poolPriceE18: pool is not initialized");
  // Uniswap V3: sqrtPriceX96^2 / 2^192 is raw token1 per raw token0.
  const ratio = sqrtPriceX96 * sqrtPriceX96;
  const baseScale = 10n ** BigInt(baseDecimals);
  const quoteScale = 10n ** BigInt(quoteDecimals);
  return baseIsToken0
    ? (ratio * baseScale * E18) / (Q192 * quoteScale)
    : (Q192 * baseScale * E18) / (ratio * quoteScale);
}

/** Uniswap V3 fees are in hundredths of a basis point. */
const FEE_UNITS = 1_000_000n;

/**
 * Output of a swap at the pool's spot price, after the pool fee and with no
 * price impact. Rounds down.
 * @param {bigint} amountInRaw
 * @param {FeeTier} fee
 * @param {bigint} sqrtPriceX96
 * @param {boolean} inIsToken0
 * @returns {bigint}
 */
export function spotOutRaw(amountInRaw, fee, sqrtPriceX96, inIsToken0) {
  if (sqrtPriceX96 <= 0n) throw new RangeError("spotOutRaw: pool is not initialized");
  const afterFee = amountInRaw * (FEE_UNITS - BigInt(fee));
  const ratio = sqrtPriceX96 * sqrtPriceX96;
  return inIsToken0 ? (afterFee * ratio) / (FEE_UNITS * Q192) : (afterFee * Q192) / (FEE_UNITS * ratio);
}

/**
 * A value read on chain, with the block it was read at and who answered.
 * @template T
 * @typedef {object} BlockReading
 * @property {T} value
 * @property {bigint} blockNumber
 * @property {string} rpcUrl
 */

export class MultiplierUnavailableError extends Error {
  /**
   * @param {Address} token
   * @param {bigint} blockNumber
   * @param {string} reason
   */
  constructor(token, blockNumber, reason) {
    super(`uiMultiplier() of ${token} at block ${blockNumber} unavailable: ${reason}`);
    this.name = "MultiplierUnavailableError";
  }
}

/**
 * Reads uiMultiplier() live at `blockNumber`. Never cached and never assumed
 * to be 1e18: a failed or zero read throws.
 * @param {KizuiClient} client
 * @param {Address} token
 * @param {bigint} blockNumber
 * @returns {Promise<BlockReading<bigint>>}
 */
export async function readUiMultiplier(client, token, blockNumber) {
  const session = client.session();
  let value;
  try {
    value = await session.publicClient.readContract({
      address: token,
      abi: erc8056Abi,
      functionName: "uiMultiplier",
      blockNumber,
    });
  } catch (err) {
    throw new MultiplierUnavailableError(token, blockNumber, err instanceof Error ? err.message.split("\n")[0] : String(err));
  }
  if (value === 0n) throw new MultiplierUnavailableError(token, blockNumber, "returned 0");
  const rpcUrl = session.answeredBy()[0];
  if (!rpcUrl) throw new MultiplierUnavailableError(token, blockNumber, "no RPC recorded as answering");
  return { value, blockNumber, rpcUrl };
}
