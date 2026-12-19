import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindings } from "../src/bindings.ts";
import { countRequest, getHistory, getLatestSpreads, getNewestSnapshot, openDb, writeAudit, type LatestSpreads } from "../src/db.ts";
import { answerDirectly } from "../src/direct.ts";
import { liveSpreads } from "../src/live.ts";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("Next was asked for the bindings");
  },
}));
vi.mock("../src/db.ts", async (original) => ({
  ...(await original<object>()),
  openDb: vi.fn(),
  countRequest: vi.fn(),
  writeAudit: vi.fn(),
  getHistory: vi.fn(),
  getLatestSpreads: vi.fn(),
  getNewestSnapshot: vi.fn(),
}));
vi.mock("../src/live.ts", () => ({ liveSpreads: vi.fn(), liveStocks: vi.fn(), liveNetwork: vi.fn(), equitySession: vi.fn(), wallStreetFor: vi.fn() }));

const given = { env: { DB: {} }, ctx: { waitUntil: () => undefined } };
const ask = (path: string, init?: RequestInit) => answerDirectly(new Request(`https://kizui.test${path}`, init), given);

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
const snapshot = (takenAt: Date) => ({
  taken_at: takenAt,
  block_number: 7n,
  rpc_url: "rpc.example",
  equity_source: "s",
  equity_session: "CLOSED" as const,
  equity_at: takenAt,
});
const stored = (takenAt: Date): LatestSpreads => ({ ...snapshot(takenAt), data: '{"usdSize":"2500","stocks":[]}' });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(openDb).mockReturnValue({ end: async () => undefined } as never);
  vi.mocked(countRequest).mockResolvedValue(1n);
  vi.mocked(writeAudit).mockResolvedValue(undefined);
  vi.mocked(liveSpreads).mockResolvedValue({ quotes: [], failures: [], poolsScanned: 3 } as never);
});

describe("answering without Next", () => {
  it("takes the API routes it has, and leaves everything else to Next", () => {
    for (const [path, init] of [["/"], ["/api/nope"], ["/api/spreads/"], ["/api/toString"], ["/api/spreads", { method: "POST" }], ["/api/spreads", { method: "HEAD" }]] as const) {
      expect(ask(path, init)).toBeNull();
    }
    expect(ask("/api/spreads")).not.toBeNull();
  });

  it("gives each route the Worker's own bindings", async () => {
    vi.mocked(getLatestSpreads).mockImplementation(async () => {
      expect(bindings()).toBe(given);
      return stored(minutesAgo(1));
    });
    expect((await ask("/api/spreads")!).status).toBe(200);
  });
});

describe("spreads from the newest snapshot", () => {
  it("are sent as stored, with the time and block they were read at", async () => {
    const takenAt = minutesAgo(4);
    vi.mocked(getLatestSpreads).mockResolvedValue(stored(takenAt));
    const res = await ask("/api/spreads")!;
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
      expect(await (await ask("/api/spreads")!).json()).toMatchObject({ data: { poolsScanned: 3, medianSwapGasUsd: null }, meta: { takenAt: null } });
    }
    expect(liveSpreads).toHaveBeenCalledTimes(2);
  });
});

describe("history", () => {
  it("puts the summary in front of the stored lists", async () => {
    const takenAt = minutesAgo(2);
    vi.mocked(getNewestSnapshot).mockResolvedValue({ id: "1", age_seconds: 120n, ...snapshot(takenAt) } as never);
    vi.mocked(getHistory).mockResolvedValue({
      token_address: "0x1",
      readings: '[{"netSpreadBps":"-5"}]',
      hourly: "[]",
      stretches: [["2", "2", "-5", minutesAgo(7).toISOString(), takenAt.toISOString()]],
    });
    expect(await (await ask("/api/history?symbol=mu&days=1")!).json()).toMatchObject({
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
    const res = await ask("/api/history?symbol=MU&days=1")!;
    expect([res.status, (await res.json()).error.code]).toEqual([404, "UNKNOWN_SYMBOL"]);
  });
});
