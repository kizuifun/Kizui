import type { BuyEvaluationInput, LegQuoteInput } from "../src/quote.js";
import type { FeeTier, TokenMeta, WallStQuote } from "../src/types.js";

export const E18 = 10n ** 18n;
export const USD = 1_000_000n; // 1 USD in 1e6

export const STOCK: TokenMeta = {
  address: "0x00000000000000000000000000000000000000A1",
  symbol: "TST",
  name: "Test Equity",
  decimals: 18,
};

export const POOL_A = "0x00000000000000000000000000000000000000B1" as const;
export const POOL_B = "0x00000000000000000000000000000000000000B2" as const;

export const WALL_ST_100: WallStQuote = {
  priceE18: 100n * E18,
  timestampIso: "2026-12-18T15:30:00.000Z",
  session: "REGULAR",
  source: "fixture",
};

/** 0.020166 gwei, ETH at 3000 USD, 150k gas: about 0.009 USD per leg. */
export const GAS = { gasPriceWei: 20_166_000n, ethUsdE18: 3000n * E18, units: 150_000n };

/**
 * What QuoterV2 would return for spending `amountInE6` USDG in a pool whose
 * spot is `spotE18` USD per token, after a fee in hundredths of a bp. Rounds down.
 */
export function buyOut(amountInE6: bigint, spotE18: bigint, fee: FeeTier): bigint {
  const tokensE18 = (amountInE6 * 10n ** 12n * E18) / spotE18;
  return (tokensE18 * (1_000_000n - BigInt(fee))) / 1_000_000n;
}

/** USDG raw (6 decimals) back for selling `tokensRaw` at `spotE18`, after the fee. */
export function sellOut(tokensRaw: bigint, spotE18: bigint, fee: FeeTier): bigint {
  const usdE6 = (tokensRaw * spotE18) / (E18 * 10n ** 12n);
  return (usdE6 * (1_000_000n - BigInt(fee))) / 1_000_000n;
}

export function leg(pool: `0x${string}`, fee: FeeTier, amountInRaw: bigint, amountOutRaw: bigint): LegQuoteInput {
  return { pool, quoteAsset: "USDG", fee, routable: true, amountInRaw, amountOutRaw, gasUnits: GAS.units };
}

/**
 * A $2500 buy in pool A at `buySpotE18`, sold back in pool B at `sellSpotE18`.
 */
export function scenario(opts: {
  buySpotE18: bigint;
  sellSpotE18: bigint;
  fee?: FeeTier;
  usdSizeE6?: bigint;
  wallSt?: WallStQuote;
  uiMultiplierE18?: bigint | null;
}): BuyEvaluationInput {
  const fee = opts.fee ?? 500;
  const usdSizeE6 = opts.usdSizeE6 ?? 2500n * USD;
  const out = buyOut(usdSizeE6, opts.buySpotE18, fee);
  return {
    stock: STOCK,
    usdSizeE6,
    usdgDecimals: 6,
    buys: [leg(POOL_A, fee, usdSizeE6, out)],
    sells: [leg(POOL_B, fee, out, sellOut(out, opts.sellSpotE18, fee))],
    uiMultiplierE18: opts.uiMultiplierE18 === undefined ? E18 : opts.uiMultiplierE18,
    gasPriceWei: GAS.gasPriceWei,
    ethUsdE18: GAS.ethUsdE18,
    wallSt: opts.wallSt ?? WALL_ST_100,
    blockNumber: 141_000_000n,
    rpcUrls: ["https://rpc.example.test"],
  };
}

/** Spot price `bps` basis points away from 100 USD. */
export function spot(bps: bigint): bigint {
  return (100n * E18 * (10_000n + bps)) / 10_000n;
}
