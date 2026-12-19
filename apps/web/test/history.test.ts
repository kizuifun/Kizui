import { describe, expect, it } from "vitest";
import { storableQuotes, type NewQuote } from "../src/db.ts";
import { segmentOf, summarizeHistory, type HistorySegment } from "../src/history.ts";
import { describeError, rpcLabel } from "../src/rpc.ts";

const START = Date.parse("2026-12-10T00:00:00Z");
const at = (minutes: number) => new Date(START + minutes * 60_000);

const reading = (takenAt: Date, bps: string, profitable: boolean) =>
  segmentOf(["1", profitable ? "1" : "0", bps, takenAt.toISOString(), takenAt.toISOString()]);

/** One reading per character, five minutes apart: P profitable, n not, "." a missing snapshot. */
function readings(pattern: string, startMinute = 0): HistorySegment[] {
  return [...pattern].flatMap((c, i) => (c === "." ? [] : [reading(at(startMinute + i * 5), c === "P" ? "-5" : "5", c === "P")]));
}

describe("summarizeHistory", () => {
  it.each([
    ["", 0n, 0n],
    ["nnn", 0n, 0n],
    ["PPP", 3n, 3n],
    ["PnPPnP", 4n, 2n],
    ["PP.PPP", 5n, 3n], // a missing snapshot ends the run
  ])("%j has %d profitable and a longest run of %d", (pattern, profitable, run) => {
    const s = summarizeHistory(readings(pattern));
    expect([s.profitable, s.longestProfitableRun]).toEqual([profitable, run]);
  });

  it("gives the longest run in minutes, from its first snapshot to its last", () => {
    const minutes = (pattern: string) => summarizeHistory(readings(pattern)).longestProfitableRunMinutes;
    expect([minutes("nn"), minutes("nPn"), minutes("PPPnP")]).toEqual([null, 0n, 10n]);
  });

  it("has no best spread when nothing was read", () => {
    expect(summarizeHistory([]).bestNetSpreadBps).toBeNull();
    expect(summarizeHistory(readings("nP")).bestNetSpreadBps).toBe(-5n);
  });

  it("tolerates a late run but not a skipped one", () => {
    const pair = (gapSeconds: number) =>
      summarizeHistory([reading(at(0), "-1", true), reading(new Date(START + gapSeconds * 1000), "-1", true)]);
    expect(pair(450).longestProfitableRun).toBe(2n);
    expect(pair(451).longestProfitableRun).toBe(1n);
  });

  it("joins a run across hourly rows and into five-minute readings", () => {
    const hour = (n: number, first: bigint, last: bigint, longest: bigint, count = 12n): HistorySegment => ({
      reading_count: count,
      profitable_count: longest,
      min_net_spread_bps: -1n,
      first_at: at(n * 60),
      last_at: at(n * 60 + 55),
      first_run: first,
      last_run: last,
      longest_run: longest,
    });
    // 3 at the end of one hour, a whole hour, then two readings.
    const s = summarizeHistory([hour(0, 1n, 3n, 4n), hour(1, 12n, 12n, 12n), ...readings("PPn", 120)]);
    expect(s.longestProfitableRun).toBe(17n);
  });
});

describe("storableQuotes", () => {
  const good: NewQuote = {
    symbol: "A",
    token_address: "0x1",
    ui_multiplier: 10n ** 18n,
    wall_st_e18: 100n * 10n ** 18n,
    best_pool: "0x2",
    best_fee_tier: 500,
    net_price_e18: 100n * 10n ** 18n,
    net_spread_bps: 0n,
    round_trip_micro: -1n,
    verdict: "NOT_PROFITABLE",
    quote_size_micro: 2_500_000_000n,
  };

  it("never lets UNPRICED, an unread multiplier, an oversized value or a copied symbol into history", () => {
    const { rows, skipped } = storableQuotes([
      good,
      { ...good, symbol: "B", verdict: "UNPRICED", net_spread_bps: null },
      { ...good, symbol: "C", ui_multiplier: null },
      { ...good, symbol: "D", ui_multiplier: 2n ** 256n - 1n },
      { ...good, symbol: "E", net_spread_bps: 2n ** 63n },
      { ...good, token_address: "0x3" },
    ]);
    expect(rows).toEqual([good]);
    expect(skipped.map((s) => s.symbol)).toEqual(["B", "C", "D", "E", "A"]);
  });
});

describe("rpc labels", () => {
  it("never shows more of a URL than its host", () => {
    expect(rpcLabel(["https://rpc.example/v2/secret", "https://rpc.example/v2/other"])).toBe("rpc.example");
    const text = describeError(new Error("eth_call: https://rpc.example/v2/secret -> timeout; https://b.example/k?x=y -> HTTP 429"));
    expect(text).toBe("Error: eth_call: rpc.example -> timeout; b.example -> HTTP 429");
  });
});
