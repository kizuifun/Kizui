import { describe, expect, it } from "vitest";
import * as quoteModule from "../src/quote.js";
import {
  evaluateBuy,
  evaluateSell,
  minAmountOut,
  ProvenanceError,
  quoteBuy,
  quoteBuys,
  quoteSell,
  routerCall,
  type BuyEvaluationInput,
} from "../src/quote.js";
import { spotOutRaw } from "../src/normalize.js";
import type { KizuiClient } from "../src/client.js";
import type { DiscoveryResult, Provenance } from "../src/types.js";
import { E18, POOL_A, scenario, spot, STOCK, USD, WALL_ST_100 } from "./fixtures.js";

/** What a naive tool would show: raw spot against Wall Street. Used only to prove the trap is real. */
function grossBps(spotE18: bigint, wallE18: bigint): bigint {
  return ((spotE18 - wallE18) * 10_000n) / wallE18;
}

describe("netSpreadBps", () => {
  it("is positive when the net price is above Wall Street", () => {
    const q = evaluateBuy(scenario({ buySpotE18: spot(100n), sellSpotE18: spot(0n) }));
    expect(q.best.netSpreadBps! > 0n).toBe(true);
    expect(q.verdict).toBe("NOT_PROFITABLE");
  });

  it("is negative when the net price is below Wall Street", () => {
    const q = evaluateBuy(scenario({ buySpotE18: spot(-100n), sellSpotE18: spot(0n) }));
    expect(q.best.netSpreadBps! < 0n).toBe(true);
  });

  it("is zero at exact parity, and parity is not a discount", () => {
    // No gas, no fee, a pool exactly at Wall Street: net price equals Wall Street.
    const input: BuyEvaluationInput = { ...scenario({ buySpotE18: spot(0n), sellSpotE18: spot(0n) }), gasPriceWei: 0n };
    const out = 25n * E18; // 2500 USD at exactly 100 USD
    const q = evaluateBuy({ ...input, buys: [{ ...input.buys[0]!, amountOutRaw: out }], sells: [{ ...input.sells[0]!, amountInRaw: out }] });
    expect(q.best.netPricePerShareE18).toBe(100n * E18);
    expect(q.best.netSpreadBps).toBe(0n);
    expect(q.verdict).toBe("NOT_PROFITABLE");
  });

  it("rounds against the buyer: a cost up, a discount toward zero", () => {
    const input: BuyEvaluationInput = { ...scenario({ buySpotE18: spot(0n), sellSpotE18: spot(0n) }), gasPriceWei: 0n };
    const spreadFor = (out: bigint) => 
      evaluateBuy({ ...input, buys: [{ ...input.buys[0]!, amountOutRaw: out }], sells: [{ ...input.sells[0]!, amountInRaw: out }] }).best.netSpreadBps;
    // 25 shares is parity: 0.4 bps dearer, then 1.6 bps cheaper.
    expect(spreadFor(25n * E18 - 10n ** 15n)).toBe(1n);
    expect(spreadFor(25n * E18 + 4n * 10n ** 15n)).toBe(-1n);
  });
});

describe("verdict", () => {
  it("a gross discount smaller than the fee is NOT_PROFITABLE", () => {
    // Pool 4 bps under Wall Street, 5 bps fee tier: looks like a discount, is a loss.
    const buySpot = spot(-4n);
    expect(grossBps(buySpot, 100n * E18)).toBe(-4n);
    const q = evaluateBuy(scenario({ buySpotE18: buySpot, sellSpotE18: spot(0n), fee: 500 }));
    expect(q.best.netSpreadBps! >= 0n).toBe(true);
    expect(q.verdict).toBe("NOT_PROFITABLE");
  });

  it("a gross discount larger than fee plus gas, with a profitable exit, is PROFITABLE", () => {
    // Buy 100 bps under Wall Street, exit in another pool 50 bps over it.
    const q = evaluateBuy(scenario({ buySpotE18: spot(-100n), sellSpotE18: spot(50n), fee: 500 }));
    expect(q.best.netSpreadBps! < 0n).toBe(true);
    expect(q.roundTrip!.roundTripUsdE6 > 0n).toBe(true);
    expect(q.verdict).toBe("PROFITABLE");
  });

  it("a discounted buy whose sell leg loses more than it gained is MARGINAL", () => {
    // Same discounted buy, but the only exit is 200 bps under Wall Street.
    const q = evaluateBuy(scenario({ buySpotE18: spot(-100n), sellSpotE18: spot(-200n), fee: 500 }));
    expect(q.best.netSpreadBps! < 0n).toBe(true);
    expect(q.roundTrip!.roundTripUsdE6 <= 0n).toBe(true);
    expect(q.verdict).toBe("MARGINAL");
  });

  it("is UNPRICED without a Wall Street price or a multiplier, and keeps the net price", () => {
    const noWall = evaluateBuy(scenario({ buySpotE18: spot(-100n), sellSpotE18: spot(50n), wallSt: { ...WALL_ST_100, priceE18: null } }));
    expect(noWall.verdict).toBe("UNPRICED");
    expect(noWall.best.netSpreadBps).toBeNull();
    expect(noWall.best.netPricePerShareE18).not.toBeNull();

    const noUi = evaluateBuy(scenario({ buySpotE18: spot(-100n), sellSpotE18: spot(50n), uiMultiplierE18: null }));
    expect(noUi.verdict).toBe("UNPRICED");
    expect(noUi.best.sharesOutE18).toBeNull();
    expect(noUi.best.netPricePerShareE18).toBeNull();
  });

  it("uses the multiplier: the same pool is cheaper per share when a token holds more shares", () => {
    const plain = evaluateBuy(scenario({ buySpotE18: spot(0n), sellSpotE18: spot(0n), uiMultiplierE18: E18 }));
    const accrued = evaluateBuy(scenario({ buySpotE18: spot(0n), sellSpotE18: spot(0n), uiMultiplierE18: (E18 * 102n) / 100n }));
    expect(accrued.best.netPricePerShareE18! < plain.best.netPricePerShareE18!).toBe(true);
    expect(accrued.verdict).toBe("MARGINAL");
  });
});

describe("ranking", () => {
  it("ranks every pool by net price per share and returns all of them", () => {
    const base = scenario({ buySpotE18: spot(-50n), sellSpotE18: spot(0n), fee: 3000 });
    const cheap = { ...base.buys[0]!, pool: POOL_A, fee: 10000 as const, amountOutRaw: (base.buys[0]!.amountOutRaw! * 101n) / 100n };
    const dear = { ...base.buys[0]!, pool: "0x00000000000000000000000000000000000000B3" as const, fee: 100 as const, amountOutRaw: (base.buys[0]!.amountOutRaw! * 99n) / 100n };
    const failed = { ...base.buys[0]!, pool: "0x00000000000000000000000000000000000000B4" as const, amountOutRaw: null, gasUnits: null, failure: "reverted" };
    const q = evaluateBuy({ ...base, buys: [dear, failed, cheap], sells: [{ ...base.sells[0]!, amountInRaw: cheap.amountOutRaw }] });
    expect(q.pools.map((p) => p.pool)).toEqual([cheap.pool, dear.pool, failed.pool]);
    expect(q.best.pool).toBe(cheap.pool); // the higher fee tier wins on net price
    expect(q.pools[2]!.netPricePerShareE18).toBeNull();
  });
});

describe("minAmountOut", () => {
  it("never exceeds the quoted output", () => {
    const provenance = evaluateBuy(scenario({ buySpotE18: spot(0n), sellSpotE18: spot(0n) })).provenance;
    const amounts = [1n, 7n, 999n, 10n ** 6n, 10n ** 18n + 1n, 2n ** 128n - 1n, 123_456_789_012_345_678_901n];
    const slippages = [0n, 1n, 5n, 30n, 50n, 100n, 1_000n, 9_999n];
    for (const amountOutRaw of amounts) {
      for (const slippageBps of slippages) {
        let floor: bigint;
        try {
          floor = minAmountOut({ amountOutRaw, provenance }, slippageBps).minAmountOutRaw;
        } catch {
          continue; // a floor that rounds to zero is refused, never invented
        }
        expect(floor <= amountOutRaw).toBe(true);
        if (slippageBps === 0n) expect(floor).toBe(amountOutRaw);
      }
    }
  });

  it("is computed from the net quote shown to the user", () => {
    const q = evaluateBuy(scenario({ buySpotE18: spot(-100n), sellSpotE18: spot(50n) }));
    const m = minAmountOut(q.best, 50n);
    expect(m.minAmountOutRaw).toBe((q.best.amountOutRaw! * 9_950n) / 10_000n);
    expect(m.provenance).toEqual(q.best.provenance);
  });
});

describe("provenance", () => {
  const good = scenario({ buySpotE18: spot(-100n), sellSpotE18: spot(50n) });
  const goodProvenance: Provenance = evaluateBuy(good).provenance;

  it("is carried by every returned object", () => {
    const q = evaluateBuy(good);
    for (const obj of [q, q.best, q.roundTrip!, ...q.pools]) {
      expect(obj.provenance.blockNumber).toBe(141_000_000n);
      expect(obj.provenance.rpcUrls).toEqual(["https://rpc.example.test"]);
      expect(obj.provenance.wallStTimestampIso).toBe(WALL_ST_100.timestampIso);
      expect(obj.provenance.session).toBe("REGULAR");
    }
  });

  const missing: Array<[string, BuyEvaluationInput]> = [
    ["blockNumber", { ...good, blockNumber: undefined as unknown as bigint }],
    ["rpcUrls", { ...good, rpcUrls: [] }],
    ["wallStTimestampIso", { ...good, wallSt: { ...WALL_ST_100, timestampIso: "" } }],
    ["session", { ...good, wallSt: { ...WALL_ST_100, session: undefined as never } }],
  ];

  it.each(missing)("evaluateBuy returns nothing without %s", (_field, input) => {
    expect(() => evaluateBuy(input)).toThrow(ProvenanceError);
  });

  it.each(missing)("evaluateSell returns nothing without %s", (_field, input) => {
    expect(() => evaluateSell({ ...input, uiMultiplierE18: E18 })).toThrow(ProvenanceError);
  });

  it.each(missing)("routerCall returns nothing without %s", (_field, input) => {
    const { best } = evaluateBuy(good);
    const provenance = {
      blockNumber: input.blockNumber,
      rpcUrls: input.rpcUrls,
      wallStTimestampIso: input.wallSt.timestampIso,
      session: input.wallSt.session,
    };
    expect(() => routerCall("buy", STOCK.address, { ...best, provenance }, 50n, 1n)).toThrow(ProvenanceError);
  });

  it.each([
    ["blockNumber", { ...goodProvenance, blockNumber: undefined }],
    ["rpcUrls", { ...goodProvenance, rpcUrls: [] }],
    ["wallStTimestampIso", { ...goodProvenance, wallStTimestampIso: "not a time" }],
    ["session", { ...goodProvenance, session: "" }],
  ])("minAmountOut returns nothing without %s", (_field, provenance) => {
    expect(() => minAmountOut({ amountOutRaw: 10n ** 18n, provenance: provenance as unknown as Provenance }, 50n)).toThrow(ProvenanceError);
  });

  it.each([
    ["wallStTimestampIso", { ...WALL_ST_100, timestampIso: undefined as never }],
    ["session", { ...WALL_ST_100, session: "lunch" as never }],
  ])("quoteBuy, quoteBuys and quoteSell return nothing without %s, before touching the network", async (_field, wallSt) => {
    const untouchable = new Proxy({} as KizuiClient, {
      get() {
        throw new Error("network touched");
      },
    });
    const base = { client: untouchable, discovery: {} as DiscoveryResult, usdSizeE6: 2500n * USD };
    const stock = STOCK.address;
    await expect(quoteBuy({ ...base, stock, wallSt })).rejects.toThrow(ProvenanceError);
    await expect(quoteBuys({ ...base, items: [{ stock, wallSt }], compareWeth: false })).rejects.toThrow(ProvenanceError);
    await expect(quoteSell({ ...base, stock, wallSt })).rejects.toThrow(ProvenanceError);
  });

  it("covers every function quote.ts exports", () => {
    const functions = Object.entries(quoteModule)
      .filter(([name, value]) => typeof value === "function" && !name.endsWith("Error"))
      .map(([name]) => name)
      .sort();
    expect(functions).toEqual([
      "assertProvenance",
      "evaluateBuy",
      "evaluateSell",
      "minAmountOut",
      "quoteBuy",
      "quoteBuys",
      "quoteSell",
      "routerCall",
    ]);
  });
});

describe("price impact", () => {
  const Q96 = 2n ** 96n;

  it("values an input at spot after the fee, in both directions", () => {
    // sqrtPrice of 2 means 4 raw token1 per raw token0.
    expect(spotOutRaw(1_000_000n, 3000, 2n * Q96, true)).toBe(3_988_000n);
    expect(spotOutRaw(4_000_000n, 3000, 2n * Q96, false)).toBe(997_000n);
  });

  it("is what the quote lost against spot, rounded up, and never below zero", () => {
    const input = scenario({ buySpotE18: spot(0n), sellSpotE18: spot(0n) });
    const out = input.buys[0]!.amountOutRaw!;
    const impact = (spotOut: bigint | null) =>
      evaluateBuy({ ...input, buys: [{ ...input.buys[0]!, spotOutRaw: spotOut }] }).best.priceImpactBps;
    expect(impact(out)).toBe(0n);
    expect(impact(out + 1n)).toBe(1n);
    expect(impact(out * 2n)).toBe(5_000n);
    expect(impact(out - 1n)).toBe(0n);
    expect(impact(null)).toBeNull();
  });
});
