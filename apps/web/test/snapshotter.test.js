import { beforeEach, describe, expect, it, vi } from "vitest";
import snapshotter from "../../snapshotter/src/index.js";
import { takeSnapshot } from "../../snapshotter/src/snapshot.js";
import { getNewestSnapshot, openDb, rollupStockQuotes } from "../src/db.js";

vi.mock("../../snapshotter/src/snapshot.js", () => ({ takeSnapshot: vi.fn() }));
vi.mock("../src/db.js", () => ({ getNewestSnapshot: vi.fn(), openDb: vi.fn(), rollupStockQuotes: vi.fn() }));

const end = vi.fn(async () => undefined);
const run = (minute) => snapshotter.scheduled({ scheduledTime: Date.UTC(2026, 11, 19, 12, minute) }, { DB: {} });

beforeEach(() => {
  vi.resetAllMocks();
  for (const level of ["log", "warn", "error"]) vi.spyOn(console, level).mockImplementation(() => undefined);
  vi.mocked(openDb).mockReturnValue({ end });
  vi.mocked(takeSnapshot).mockResolvedValue({ id: 1n, blockNumber: 7n, stored: 70, profitable: 0, skipped: [], searchRefused: null });
  vi.mocked(rollupStockQuotes).mockResolvedValue({ collapsed: 0n, hours: 0n });
});

describe("the snapshot worker", () => {
  it("takes one every five minutes, however young the last one is", async () => {
    vi.mocked(getNewestSnapshot).mockResolvedValue({ age_seconds: 150n });
    await run(35);
    expect(takeSnapshot).toHaveBeenCalledTimes(1);
  });

  it("does nothing two minutes later when that worked", async () => {
    vi.mocked(getNewestSnapshot).mockResolvedValue({ age_seconds: 90n });
    await run(37);
    expect(takeSnapshot).not.toHaveBeenCalled();
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("tries again two minutes later when it did not, or when there is none at all", async () => {
    for (const newest of [{ age_seconds: 385n }, null]) {
      vi.mocked(getNewestSnapshot).mockResolvedValue(newest);
      await run(37);
    }
    expect(takeSnapshot).toHaveBeenCalledTimes(2);
  });

  it("collapses old readings in the first run of an hour that stores one, the second attempt included", async () => {
    vi.mocked(getNewestSnapshot).mockResolvedValue({ age_seconds: 385n });
    await run(2);
    await run(5);
    expect(rollupStockQuotes).toHaveBeenCalledTimes(1);
  });

  it("logs why it failed, without the key in an RPC address, and still lets go of the database", async () => {
    vi.mocked(takeSnapshot).mockRejectedValue(new Error("no answer from https://rpc.example/v2/secret"));
    await run(35);
    expect(console.error).toHaveBeenCalledWith("snapshot failed, nothing written: Error: no answer from rpc.example");
    expect(end).toHaveBeenCalledTimes(1);
  });
});
