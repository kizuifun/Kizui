import { describe, expect, it } from "vitest";
import { formatFixed, parseFixed } from "../src/format.js";
import { sellAmountRaw } from "../src/normalize.js";
import { evaluateSell, minAmountOut, routerCall, type LegQuoteInput } from "../src/quote.js";
import { E18, GAS, POOL_A, POOL_B, STOCK, USD, WALL_ST_100, leg, sellOut, spot } from "./fixtures.js";

const SIZE = 2500n * USD;

function sell(legs: (amount: bigint) => LegQuoteInput[], ui = E18) {
  const amount = sellAmountRaw(SIZE, WALL_ST_100.priceE18!, ui, 18);
  return evaluateSell({
    stock: STOCK,
    usdSizeE6: SIZE,
    usdgDecimals: 6,
    sells: legs(amount),
    uiMultiplierE18: ui,
    gasPriceWei: GAS.gasPriceWei,
    ethUsdE18: GAS.ethUsdE18,
    wallSt: WALL_ST_100,
    blockNumber: 1n,
    rpcUrls: ["https://rpc.example.test"],
  });
}

describe("evaluateSell", () => {
  it("sizes a sell in shares, so a multiplier of 2 needs half the tokens", () => {
    expect(sellAmountRaw(SIZE, 100n * E18, E18, 18)).toBe(25n * E18);
    expect(sellAmountRaw(SIZE, 100n * E18, 2n * E18, 18)).toBe((25n * E18) / 2n);
    const q = sell((a) => [leg(POOL_A, 500, a, sellOut(a, spot(0n) * 2n, 500))], 2n * E18);
    expect(q.sharesInE18).toBe(25n * E18);
    expect(q.best.netSpreadBps! < 0n).toBe(true);
  });

  it("is below Wall Street at parity, because the fee and gas come out", () => {
    const q = sell((a) => [leg(POOL_A, 500, a, sellOut(a, spot(0n), 500))]);
    // Five bps of fee plus gas, rounded against the seller.
    expect(q.best.netSpreadBps).toBe(-6n);
  });

  it("ranks the highest net price first and never picks a pool the router cannot execute", () => {
    const q = sell((a) => [
      leg(POOL_A, 3000, a, sellOut(a, spot(0n), 3000)),
      { ...leg(POOL_B, 500, a, sellOut(a, spot(0n), 500)), routable: false },
    ]);
    expect(q.pools.map((p) => p.pool)).toEqual([POOL_B, POOL_A]);
    expect(q.best.pool).toBe(POOL_A);
  });
});

describe("routerCall", () => {
  const q = sell((a) => [leg(POOL_A, 500, a, sellOut(a, spot(0n), 500)), { ...leg(POOL_B, 500, a, 1n), routable: false }]);

  it("carries the quoted input and the same floor minAmountOut gives", () => {
    const call = routerCall("sell", STOCK.address, q.best, 50n, 123n)!;
    expect(call.functionName).toBe("sellStock");
    expect(call.args).toEqual([STOCK.address, 500, q.best.amountInRaw, minAmountOut(q.best, 50n).minAmountOutRaw, 123n]);
  });

  it("is null for a pool the router cannot execute", () => {
    expect(routerCall("sell", STOCK.address, q.pools.find((p) => !p.routable)!, 50n, 123n)).toBeNull();
  });
});

describe("parseFixed", () => {
  it("is exact and reverses formatFixed", () => {
    expect(parseFixed("361.44", 18)).toBe(361_440_000_000_000_000_000n);
    expect(parseFixed("2500", 6)).toBe(2_500_000_000n);
    expect(formatFixed(parseFixed("1234567.5", 6), 6, { grouping: false })).toBe("1234567.5");
  });

  it("refuses anything it would have to guess at", () => {
    for (const bad of ["", "-1", "+1", "1e3", ".5", "1.", "1,000", " 1", "0x10", "NaN", "1.1234567"]) {
      expect(parseFixed(bad, 6)).toBeNull();
    }
  });
});
