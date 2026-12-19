import { describe, expect, it } from "vitest";
import { rulesOf, spanOf } from "../public/js/candles.js";
import { money, price } from "../public/js/format.js";
import { fixed, marketsOf } from "../public/js/futures.js";
import { closeOn, deepen, equityOf, feeRateOf, fillOf, liquidationOf, mostMargin, newAccount, openOn, priceOf, readAccount, replay, START, triggeredAt, valueAt, worthOf, writeAccount } from "../public/js/practice-rules.js";

const px = (n) => BigInt(Math.round(n * 1e4)) * 10n ** 4n;
const usd = (n) => BigInt(Math.round(n * 1e6));
const level = (price, size) => ({ px: px(price), sz: px(size) });
const now = Date.UTC(2026, 0, 5, 15);
const stamp = { id: "a", now };
const order = (more) => ({
  symbol: "NVDA", coin: "xyz:NVDA", side: "long", margin: usd(1000), leverage: 10n, maxLeverage: 10n,
  feeRate: 90_000n, sizeDecimals: 3, takeProfit: null, stopLoss: null, ...more,
});
/** A position at one price, whatever its size. */
const at100 = (more) => openOn(newAccount(), order(more), [level(100, 1_000_000)], px(100), stamp);

describe("practice fees", () => {
  it("follow the venue's own formula", () => {
    // 0.045% doubled, with nine tenths off in growth mode.
    expect(feeRateOf(10_000n, false)).toBe(900_000n);
    expect(feeRateOf(10_000n, true)).toBe(90_000n);
    expect(feeRateOf(5_000n, false)).toBe(675_000n);
    expect(feeRateOf(0n, false)).toBe(450_000n);
  });
});

describe("practice orders", () => {
  it("pay the price of every level they take from", () => {
    const { position, account } = openOn(newAccount(), order({ margin: usd(30), leverage: 10n }), [level(100, 1), level(200, 5)], px(100), stamp);
    expect([position.size, position.cost]).toEqual([px(2), usd(300)]);
    expect(priceOf(position.cost, position.size)).toBe(px(150));
    expect(account.cash).toBe(START - usd(30) - position.fee);
  });

  it("never cost more than the margin that was given, and are cut to what the market divides", () => {
    for (const margin of [1.234567, 77.7, 999.999999]) {
      const { position } = openOn(newAccount(), order({ margin: usd(margin) }), [level(140.47, 0.795), level(140.53, 9999)], px(140.47), stamp);
      expect(position.margin).toBeLessThanOrEqual(usd(margin));
      expect(position.size % 10n ** 5n).toBe(0n);
    }
  });

  it("round against the trader on either side", () => {
    const book = [level(0.3333, 10)];
    const size = 33_333_333n;
    expect(fillOf(book, size, true) - fillOf(book, size, false)).toBe(1n);
    expect(fillOf(book, px(11), true)).toBeNull();
  });

  it("are refused with a reason", () => {
    const why = (more) => at100(more).problem;
    expect(why({ margin: usd(0.5) })).toMatch(/smallest position is 10/);
    expect(why({ margin: usd(10_000) })).toMatch(/more than the practice dollars/);
    expect(why({ takeProfit: px(99) })).toMatch(/above the price now for a long/);
    expect(why({ side: "short", takeProfit: px(101) })).toMatch(/below the price now for a short/);
    expect(why({ stopLoss: px(101) })).toMatch(/below the price now/);
    expect(why({ stopLoss: px(90.1) })).toMatch(/past the liquidation price/);
    expect(why({ takeProfit: px(110), stopLoss: px(97) })).toBeNull();
    expect(openOn(newAccount(), order({ margin: 1n }), [], px(100), stamp).problem).toMatch(/smallest/);
    // Half of the order is filled far above the market.
    expect(openOn(newAccount(), order(), [level(100, 50), level(130, 5000)], px(100), stamp).problem).toMatch(/too thin/);
  });

  it("can use everything there is, fee included", () => {
    const margin = mostMargin(START, 10n, 900_000n);
    const { account, problem } = at100({ margin, feeRate: 900_000n });
    expect(problem).toBeNull();
    expect(account.cash).toBeGreaterThanOrEqual(0n);
    expect(account.cash).toBeLessThan(usd(2));
  });
});

describe("a deeper view of the book", () => {
  it("adds only what the fine one did not hold", () => {
    const fine = [level(100, 2), level(101, 3)];
    expect(deepen(fine, [level(102, 4), level(105, 10)])).toEqual([...fine, level(105, 9)]);
    expect(deepen(fine, [level(110, 5)])).toEqual(fine);
  });
});

describe("liquidation", () => {
  it("is where half of the smallest margin is left", () => {
    for (const side of ["long", "short"]) {
      const { position } = at100({ side });
      const price = liquidationOf(position);
      const value = valueAt(position, price);
      const left = position.margin + (side === "long" ? value - position.cost : position.cost - value);
      const gap = left - value / 20n;
      expect(gap > -10n && gap < 10n).toBe(true);
    }
    expect(Number(liquidationOf(at100({}).position)) / 1e8).toBeCloseTo(94.7368, 3);
    expect(Number(liquidationOf(at100({ side: "short" }).position)) / 1e8).toBeCloseTo(104.7619, 3);
  });

  it("does not exist for a long without leverage", () => {
    expect(liquidationOf(at100({ leverage: 1n }).position)).toBeNull();
  });

  it("takes the whole margin and both directions of nothing more", () => {
    const { account, position } = at100({});
    const after = closeOn(account, "a", { value: valueAt(position, px(94)), reason: "LIQUIDATED", at: now });
    expect(after.cash).toBe(START - position.margin - position.fee);
    expect(after.history[0].net).toBe(-position.margin - position.fee);
  });
});

describe("profit and loss", () => {
  it("is after both fees, the same for a long up and a short down", () => {
    for (const [side, price] of [["long", 101], ["short", 99]]) {
      const { account, position } = at100({ side });
      const { net } = worthOf(position, px(price));
      const closing = (valueAt(position, px(price)) * 90_000n + 999_999_999n) / 1_000_000_000n;
      expect(net).toBe(usd(100) - position.fee - closing);
      const after = closeOn(account, "a", { value: valueAt(position, px(price)), reason: "CLOSED", at: now });
      expect(after.cash).toBe(START + net);
      expect(after.history[0].net).toBe(net);
    }
  });

  it("loses money when the price has not moved", () => {
    expect(worthOf(at100({}).position, px(100)).net).toBeLessThan(0n);
  });

  it("never loses more than the margin and the fee", () => {
    const { position } = at100({});
    expect(worthOf(position, px(1))).toEqual({ back: 0n, net: -position.margin - position.fee });
  });

  it("adds up to the account, and is unknown while one price is", () => {
    const { account, position } = at100({});
    expect(equityOf(account, () => px(101))).toBe(START + worthOf(position, px(101)).net);
    expect(equityOf(account, () => null)).toBeNull();
  });

  it("closes a position once", () => {
    const { account, position } = at100({});
    const exit = { value: position.cost, reason: "CLOSED", at: now };
    const after = closeOn(account, "a", exit);
    expect(closeOn(after, "a", exit)).toBe(after);
  });
});

describe("stops", () => {
  const long = at100({ takeProfit: px(105), stopLoss: px(97) }).position;
  const short = at100({ side: "short", takeProfit: px(95), stopLoss: px(103) }).position;
  const candle = (o, h, l, t = now) => ({ t, o: px(o), h: px(h), l: px(l) });

  it("go off on the right side", () => {
    expect([106, 100, 97, 90].map((p) => triggeredAt(long, px(p)))).toEqual(["TAKE_PROFIT", null, "STOP_LOSS", "LIQUIDATED"]);
    expect([94, 100, 103, 110].map((p) => triggeredAt(short, px(p)))).toEqual(["TAKE_PROFIT", null, "STOP_LOSS", "LIQUIDATED"]);
  });

  it("are found afterwards in the candles", () => {
    expect(replay(long, [candle(100, 101, 99), candle(100, 106, 99, now + 1)])).toEqual({ reason: "TAKE_PROFIT", price: px(105), at: now + 1 });
    expect(replay(short, [candle(100, 104, 99)])).toEqual({ reason: "STOP_LOSS", price: px(103), at: now });
    expect(replay(long, [candle(100, 101, 99)])).toBeNull();
  });

  it("count as the loss when one candle reached both", () => {
    expect(replay(long, [candle(100, 106, 90)]).reason).toBe("STOP_LOSS");
    expect(replay(short, [candle(100, 110, 90)]).reason).toBe("STOP_LOSS");
  });

  it("do not help when the price jumped past them", () => {
    expect(replay(long, [candle(96, 99, 96)])).toMatchObject({ reason: "STOP_LOSS", price: px(96) });
    expect(replay(long, [candle(90, 99, 90)]).reason).toBe("LIQUIDATED");
    expect(replay(long, [candle(110, 111, 109)])).toMatchObject({ reason: "TAKE_PROFIT", price: px(105) });
  });

  it("without a stop, liquidation is found too", () => {
    const { position } = at100({});
    expect(replay(position, [candle(100, 101, 94)])).toMatchObject({ reason: "LIQUIDATED", price: liquidationOf(position) });
  });
});

describe("the stored account", () => {
  it("comes back exactly as it was", () => {
    const { account, position } = at100({ stopLoss: px(97) });
    expect(readAccount(writeAccount(account))).toEqual(account);
    const closed = closeOn(account, "a", { value: position.cost, reason: "CLOSED", at: now });
    expect(readAccount(writeAccount(closed))).toEqual(closed);
  });

  it("is nothing when it cannot be read", () => {
    const broken = writeAccount(at100({}).account).replace('"side":"long"', '"side":"up"');
    for (const text of [null, "", "{", "{}", '{"cash":5,"positions":[],"history":[]}', broken]) expect(readAccount(text)).toBeNull();
  });
});

describe("the futures markets", () => {
  const figures = { markPx: "140.44", prevDayPx: "139.93", dayNtlVlm: "60793274.9056200013", openInterest: "2918810.3260000004", funding: "-0.0000027318" };
  const listed = (name, more) => ({ name: `xyz:${name}`, szDecimals: 3, maxLeverage: 10, deployerFeeScale: "1.0", growthMode: "enabled", ...more });

  it("are read exactly, and cut where the source writes more digits than fit", () => {
    expect(fixed("140.44")).toBe(px(140.44));
    expect(fixed("60793274.9056200013")).toBe(6_079_327_490_562_000n);
    expect(fixed("")).toBeNull();
    const [m] = marketsOf([listed("NVDA")], [figures]);
    expect(m).toMatchObject({ symbol: "NVDA", mark: px(140.44), volume: 60_793_274_905_620n, maxLeverage: 10n, feeRate: 90_000n });
    expect(m.openInterest).toBe(409_917_722_183_440n);
  });

  it("leave out what Kizui does not list, what is gone and what has no price", () => {
    const universe = [listed("GOLD"), listed("NVDA", { isDelisted: true }), listed("TSLA"), listed("AAPL")];
    expect(marketsOf(universe, [figures, figures, { ...figures, markPx: "" }, figures]).map((m) => m.symbol)).toEqual(["AAPL"]);
  });
});

describe("the candle chart", () => {
  it("rules the plot at round prices inside it", () => {
    const [low, high] = [px(139.97), px(141.53)];
    const rules = rulesOf(low, high);
    expect(rules).toEqual([px(140), px(140.5), px(141), px(141.5)]);
    expect(rulesOf(px(0.5), px(0.5) + 1n).length).toBeLessThan(2);
  });

  it("has room around a price that never moved", () => {
    const [low, high] = spanOf([px(100), px(100)]);
    expect(low < px(100) && high > px(100)).toBe(true);
  });
});

describe("practice figures", () => {
  it("are cut, and a loss is never shown smaller", () => {
    expect(money(-1n, 6)).toBe("-$0.01");
    expect(money(1_999_999n, 6)).toBe("$1.99");
    expect([price(px(140.449)), price(px(12.3456)), price(px(3.0971))]).toEqual(["$140.44", "$12.345", "$3.0971"]);
  });
});
