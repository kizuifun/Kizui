import { afterEach, describe, expect, it, vi } from "vitest";
import { EquityUnavailableError, loadWallStreet, type EquityQuote, type EquitySource } from "../src/equity/index.ts";
import { createYahooSource, parseYahoo } from "../src/equity/yahoo.ts";

const E18 = 10n ** 18n;
const unix = (iso: string) => Date.parse(iso) / 1000;
const REGULAR_DATE = "Fri, 18 Dec 2026 16:00:00 GMT"; // 11:00 in New York
const AT = unix("2026-12-18T15:59:58Z");
const HOURS = {
  pre: { start: unix("2026-12-18T09:00:00Z"), end: unix("2026-12-18T14:30:00Z") },
  regular: { start: unix("2026-12-18T14:30:00Z"), end: unix("2026-12-18T21:00:00Z") },
  post: { start: unix("2026-12-18T21:00:00Z"), end: unix("2026-12-19T01:00:00Z") },
};

/** A response body. The price is given as text so that it reaches the parser exactly as written. */
function body(rows: Array<{ price: string } & Record<string, unknown>>): string {
  const metas = rows.map(({ price, ...over }) => {
    const meta = { currency: "USD", instrumentType: "EQUITY", regularMarketTime: AT, currentTradingPeriod: HOURS, ...over };
    return `{"response":[{"meta":{"regularMarketPrice":${price},${JSON.stringify(meta).slice(1)}}]}`;
  });
  return `{"spark":{"result":[${metas.join(",")}],"error":null}}`;
}

describe("parseYahoo", () => {
  it("keeps the price exactly as written, beyond what a float can hold", () => {
    expect(parseYahoo(body([{ symbol: "NVDA", price: "135.2400000000000001" }]), REGULAR_DATE).get("NVDA")).toEqual({
      priceE18: 135_240_000_000_000_000_100n,
      timestampIso: "2026-12-18T15:59:58.000Z",
      session: "REGULAR",
    });
  });

  it.each([
    ["Fri, 18 Dec 2026 08:59:59 GMT", "CLOSED"],
    ["Fri, 18 Dec 2026 09:00:00 GMT", "PRE_MARKET"],
    ["Fri, 18 Dec 2026 14:30:00 GMT", "REGULAR"],
    ["Fri, 18 Dec 2026 21:00:00 GMT", "AFTER_HOURS"],
    ["Sat, 19 Dec 2026 01:00:00 GMT", "CLOSED"],
  ])("takes the session at %s from the hours it was sent: %s", (date, session) => {
    expect(parseYahoo(body([{ symbol: "A", price: "5" }]), date).get("A")?.session).toBe(session);
  });

  it("follows an early close", () => {
    const early = {
      ...HOURS,
      regular: { ...HOURS.regular, end: unix("2026-12-18T18:00:00Z") },
      post: { start: unix("2026-12-18T18:00:00Z"), end: unix("2026-12-18T22:00:00Z") },
    };
    const text = body([{ symbol: "A", price: "5", currentTradingPeriod: early }]);
    expect(parseYahoo(text, "Fri, 18 Dec 2026 19:00:00 GMT").get("A")?.session).toBe("AFTER_HOURS");
  });

  it("leaves out anything that is not a dollar stock or fund with a price, a time and hours", () => {
    const text = body([
      { symbol: "A", price: "null" },
      { symbol: "B", price: "0" },
      { symbol: "C", price: "1e2" },
      { symbol: "D", price: "5", regularMarketTime: null },
      { symbol: "E", price: "5", currentTradingPeriod: undefined },
      { symbol: "F", price: "5", currency: "GBp" },
      { symbol: "G", price: "5", instrumentType: "CRYPTOCURRENCY" },
      { symbol: "H", price: "5", instrumentType: "ETF" },
    ]);
    expect([...parseYahoo(text, REGULAR_DATE).keys()]).toEqual(["H"]);
  });

  it("throws rather than guess the session or the body", () => {
    expect(() => parseYahoo(body([]), null)).toThrow(EquityUnavailableError);
    expect(() => parseYahoo("<html>", REGULAR_DATE)).toThrow(EquityUnavailableError);
    expect(() => parseYahoo('{"spark":{"result":null}}', REGULAR_DATE)).toThrow(EquityUnavailableError);
  });
});

describe("createYahooSource", () => {
  afterEach(() => vi.unstubAllGlobals());

  const stub = (answer: (tickers: string[]) => Response) => {
    const asked: string[][] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      const tickers = new URL(url).searchParams.get("symbols")!.split(",");
      asked.push(tickers);
      return answer(tickers);
    });
    return asked;
  };
  const ok = (tickers: string[]) =>
    new Response(body(tickers.map((symbol) => ({ symbol, price: "500.5" }))), { headers: { date: REGULAR_DATE } });

  it("sends only ticker-shaped symbols and maps class shares back", async () => {
    const asked = stub(ok);
    const quotes = await createYahooSource().fetchQuotes(["BRK.B", "A,B&x=y", "TOOLONG", "nvda"]);
    expect(asked).toEqual([["BRK-B"]]);
    expect([...quotes]).toEqual([["BRK.B", { priceE18: (5005n * E18) / 10n, timestampIso: "2026-12-18T15:59:58.000Z", session: "REGULAR" }]]);
  });

  it("asks for 20 at a time, and a batch it knows nothing about does not lose the others", async () => {
    const symbols = Array.from({ length: 41 }, (_, i) => `A${String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26))}`);
    const none = '{"spark":{"result":null,"error":{"code":"Not Found","description":"No data found for spark symbols"}}}';
    const asked = stub((t) => (t.length === 1 ? new Response(none, { status: 404 }) : ok(t)));
    expect((await createYahooSource().fetchQuotes(symbols)).size).toBe(40);
    expect(asked.map((t) => t.length)).toEqual([20, 20, 1]);
  });

  it("turns any other HTTP error into EquityUnavailableError", async () => {
    stub(() => new Response("Too Many Requests", { status: 429 }));
    await expect(createYahooSource().fetchQuotes(["SPY"])).rejects.toThrow(EquityUnavailableError);
  });
});

describe("loadWallStreet", () => {
  const now = Date.parse("2026-12-18T16:00:00Z");
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const source = (quotes: Record<string, EquityQuote>): EquitySource => ({
    name: "fixture",
    fetchQuotes: async () => new Map(Object.entries(quotes)),
  });

  it("has no price for a missing symbol, or for one over 15 minutes old in the regular session", async () => {
    const w = await loadWallStreet(
      source({
        FRESH: { priceE18: E18, timestampIso: ago(15), session: "REGULAR" },
        STALE: { priceE18: E18, timestampIso: ago(16), session: "REGULAR" },
      }),
      ["FRESH", "STALE", "MISSING"],
      now,
    );
    expect(w.quotes.get("FRESH")!.priceE18).toBe(E18);
    expect(w.quotes.get("STALE")).toMatchObject({ priceE18: null, timestampIso: ago(16), session: "REGULAR" });
    expect(w.quotes.get("MISSING")).toMatchObject({ priceE18: null, session: "REGULAR" });
    // The age shown is that of prices in use, not of one that was thrown away.
    expect(w.equityAt).toBe(ago(15));
  });

  it("accepts an old price outside the regular session, with its real time", async () => {
    const w = await loadWallStreet(source({ A: { priceE18: E18, timestampIso: ago(900), session: "CLOSED" } }), ["A"], now);
    expect(w.quotes.get("A")).toMatchObject({ priceE18: E18, timestampIso: ago(900) });
  });

  it("is unavailable when nothing comes back", async () => {
    await expect(loadWallStreet(source({}), ["A"], now)).rejects.toThrow(EquityUnavailableError);
  });
});
