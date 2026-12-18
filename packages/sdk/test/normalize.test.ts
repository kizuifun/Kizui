import { describe, expect, it } from "vitest";
import { effectiveSharePrice, poolPriceE18, tokensToSharesE18 } from "../src/normalize.js";
import { formatFixed } from "../src/format.js";

const E18 = 10n ** 18n;

describe("effectiveSharePrice", () => {
  it("divides by a multiplier above 1e18: a token is worth more than one share", () => {
    // 1.25 shares per token: a 100 USD token is 80 USD per share.
    expect(effectiveSharePrice(100n * E18, 1_250_000_000_000_000_000n)).toBe(80n * E18);
  });

  it("divides by a multiplier below 1e18: a token is worth less than one share", () => {
    // 0.8 shares per token: a 100 USD token is 125 USD per share.
    expect(effectiveSharePrice(100n * E18, 800_000_000_000_000_000n)).toBe(125n * E18);
  });

  it("is the identity at exactly 1e18", () => {
    expect(effectiveSharePrice(123_456_789n, E18)).toBe(123_456_789n);
  });

  it("rejects a zero or negative multiplier instead of assuming 1e18", () => {
    expect(() => effectiveSharePrice(100n * E18, 0n)).toThrow(RangeError);
    expect(() => effectiveSharePrice(100n * E18, -1n)).toThrow(RangeError);
  });

  it("matches a real on-chain multiplier (DPZ, 1.00367794969493)", () => {
    const ui = 1_003_677_949_694_930_000n;
    const price = effectiveSharePrice(400n * E18, ui);
    expect(price < 400n * E18).toBe(true);
    expect(price).toBe((400n * E18 * E18) / ui);
  });
});

describe("tokensToSharesE18", () => {
  it("scales token amounts by the multiplier and the token's decimals", () => {
    expect(tokensToSharesE18(2n * E18, 18, 1_500_000_000_000_000_000n)).toBe(3n * E18);
    expect(tokensToSharesE18(2_000_000n, 6, E18)).toBe(2n * E18);
  });
});

describe("poolPriceE18", () => {
  it("reads sqrtPriceX96^2 / 2^192 as token1 per token0, not the inverse", () => {
    // sqrtPriceX96 = 2 * 2^96: 4 raw token1 per raw token0.
    const sqrt = 2n * 2n ** 96n;
    expect(poolPriceE18({ sqrtPriceX96: sqrt, baseIsToken0: true, baseDecimals: 0, quoteDecimals: 0 })).toBe(4n * E18);
    expect(poolPriceE18({ sqrtPriceX96: sqrt, baseIsToken0: false, baseDecimals: 0, quoteDecimals: 0 })).toBe(E18 / 4n);
  });

  it("prices WETH (token0, 18 dec) in USDG (token1, 6 dec) at 3000", () => {
    // 3000 USDG per WETH: 3000e6 raw token1 per 1e18 raw token0.
    // sqrtPriceX96 = sqrt(3000e6 / 1e18) * 2^96, built exactly from its square.
    const ratioQ192 = (3000n * 10n ** 6n * 2n ** 192n) / 10n ** 18n;
    let sqrt = 1n << 100n;
    for (let i = 0; i < 200; i++) sqrt = (sqrt + ratioQ192 / sqrt) / 2n;
    const price = poolPriceE18({ sqrtPriceX96: sqrt, baseIsToken0: true, baseDecimals: 18, quoteDecimals: 6 });
    expect(price / E18).toBe(2999n); // the integer square root rounds a hair under 3000
    expect(price > 2_999_999_000_000_000_000_000n).toBe(true);
  });

  it("is the same in both directions at a ratio of exactly 1", () => {
    // sqrtPriceX96 = 2^96 means 1 raw token0 per raw token1.
    const sqrt = 2n ** 96n;
    // base = token1 (18 dec), quote = token0 (6 dec): 1e18 raw base buys 1e18 raw quote = 1e12 whole quote.
    expect(poolPriceE18({ sqrtPriceX96: sqrt, baseIsToken0: false, baseDecimals: 18, quoteDecimals: 6 })).toBe(10n ** 12n * E18);
    expect(poolPriceE18({ sqrtPriceX96: sqrt, baseIsToken0: true, baseDecimals: 6, quoteDecimals: 18 })).toBe(E18 / 10n ** 12n);
  });
});

describe("formatFixed", () => {
  it("formats at the edge without floats and never shows a missing value as zero", () => {
    expect(formatFixed(1_234_567_890n, 6, { maxFraction: 2 })).toBe("1,234.56");
    expect(formatFixed(-25n, 0, { suffix: " bps" })).toBe("-25 bps");
    expect(formatFixed(null, 6)).toBe("unavailable");
  });
});
