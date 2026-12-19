import { beforeEach, describe, expect, it, vi } from "vitest";
import { countRequest, getHistory, getLatestSpreads, getNewestSnapshot, openDb, writeAudit } from "../src/db.js";
import { liveSpreads } from "../src/live.js";
import worker from "../src/worker.js";

vi.mock("../src/db.js", async (original) => ({
  ...(await original()),
  openDb: vi.fn(),
  countRequest: vi.fn(),
  writeAudit: vi.fn(),
  getHistory: vi.fn(),
  getLatestSpreads: vi.fn(),
  getNewestSnapshot: vi.fn(),
}));
vi.mock("../src/live.js", () => ({ liveSpreads: vi.fn(), liveStocks: vi.fn(), liveNetwork: vi.fn(), equitySession: vi.fn(), wallStreetFor: vi.fn() }));

const ctx = { waitUntil: () => undefined };
/** The static files: every page answers with its own address. */
const files = { fetch: async (request) => new Response(new URL(request.url).pathname, { headers: { etag: '"file"' } }) };
const env = { DB: { connectionString: "postgresql://test" }, ASSETS: files };
const ask = (path, init) => worker.fetch(new Request(`https://kizui.test${path}`, init), env, ctx);

const minutesAgo = (n) => new Date(Date.now() - n * 60_000);
const snapshot = (takenAt) => ({
  taken_at: takenAt,
  block_number: 7n,
  rpc_url: "rpc.example",
  equity_source: "s",
  equity_session: "CLOSED",
  equity_at: takenAt,
});
const stored = (takenAt) => ({ ...snapshot(takenAt), data: '{"usdSize":"2500","stocks":[]}' });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(openDb).mockReturnValue({ end: async () => undefined });
  vi.mocked(countRequest).mockResolvedValue(1n);
  vi.mocked(writeAudit).mockResolvedValue(undefined);
  vi.mocked(liveSpreads).mockResolvedValue({ quotes: [], failures: [], poolsScanned: 3 });
});

describe("addresses", () => {
  it("that no route or page has get the 404 page, under its status", async () => {
    for (const path of ["/api", "/api/nope", "/api/toString", "/404", "/index.html"]) {
      const res = await ask(path);
      expect([res.status, await res.text(), res.headers.get("etag")]).toEqual([404, "/404", null]);
    }
  });

  it("lose a slash at the end, and keep the question", async () => {
    for (const [path, to] of [["/desk/", "/desk"], ["/desk/?symbol=MU", "/desk?symbol=MU"], ["/history/nvda/", "/history/nvda"], ["//evil.test/", "/evil.test"]]) {
      const res = await ask(path);
      expect([res.status, res.headers.get("location")]).toEqual([308, to]);
    }
  });

  it("that are not listed here are left to the static files", async () => {
    const res = await ask("/desk");
    expect([res.status, await res.text()]).toEqual([200, "/desk"]);
  });
});

describe("methods", () => {
  it("a route does not have are refused, and OPTIONS says which it has", async () => {
    expect((await ask("/api/spreads", { method: "POST" })).status).toBe(405);
    expect((await ask("/api/mcp", { method: "DELETE" })).status).toBe(405);
    expect((await ask("/api/spreads", { method: "OPTIONS" })).headers.get("allow")).toBe("GET, HEAD, OPTIONS");
    expect((await ask("/api/mcp", { method: "OPTIONS" })).headers.get("allow")).toBe("GET, HEAD, OPTIONS, POST");
  });

  it("HEAD answers like GET, without the body", async () => {
    vi.mocked(getLatestSpreads).mockResolvedValue(stored(minutesAgo(1)));
    const res = await ask("/api/spreads", { method: "HEAD" });
    expect([res.status, res.headers.get("content-type"), await res.text()]).toEqual([200, "application/json", ""]);
  });
});

describe("spreads from the newest snapshot", () => {
  it("are sent as stored, with the time and block they were read at", async () => {
    const takenAt = minutesAgo(4);
    vi.mocked(getLatestSpreads).mockResolvedValue(stored(takenAt));
    const res = await ask("/api/spreads");
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toMatchObject({
      ok: true,
      data: { usdSize: "2500", stocks: [] },
      meta: { takenAt: takenAt.toISOString(), blockNumber: "7", rpc: "rpc.example", equitySession: "CLOSED" },
    });
    expect(liveSpreads).not.toHaveBeenCalled();
  });

  it("are read from the chain instead when the snapshot is missing or old", async () => {
    for (const latest of [null, stored(minutesAgo(16))]) {
      vi.mocked(getLatestSpreads).mockResolvedValue(latest);
      expect(await (await ask("/api/spreads")).json()).toMatchObject({ data: { poolsScanned: 3, medianSwapGasUsd: null }, meta: { takenAt: null } });
    }
    expect(liveSpreads).toHaveBeenCalledTimes(2);
  });
});

describe("history", () => {
  it("puts the summary in front of the stored lists", async () => {
    const takenAt = minutesAgo(2);
    vi.mocked(getNewestSnapshot).mockResolvedValue({ id: "1", age_seconds: 120n, ...snapshot(takenAt) });
    vi.mocked(getHistory).mockResolvedValue({
      token_address: "0x1",
      readings: '[{"netSpreadBps":"-5"}]',
      hourly: "[]",
      stretches: [["2", "2", "-5", minutesAgo(7).toISOString(), takenAt.toISOString()]],
    });
    expect(await (await ask("/api/history?symbol=mu&days=1")).json()).toMatchObject({
      data: {
        symbol: "MU",
        usdSize: "2500",
        summary: { snapshots: "2", profitableSnapshots: "2", bestNetSpreadBps: "-5", longestProfitableRun: "2", longestProfitableRunMinutes: "5" },
        readings: [{ netSpreadBps: "-5" }],
        hourly: [],
      },
      meta: { takenAt: takenAt.toISOString() },
    });
  });

  it("says when a stock has none", async () => {
    vi.mocked(getHistory).mockResolvedValue(null);
    const res = await ask("/api/history?symbol=MU&days=1");
    expect([res.status, (await res.json()).error.code]).toEqual([404, "UNKNOWN_SYMBOL"]);
  });
});
