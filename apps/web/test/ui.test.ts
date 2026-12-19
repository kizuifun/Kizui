import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { falloff, FAMILIES, GAP, lineRange, lineSpan, type Box } from "../src/ui/geometry.ts";
import type { History } from "../src/ui/data.ts";
import { apart, LOOP, sizeOf, turnOf } from "../src/ui/dots.ts";
import { amount, bps, feeTier, gasUsd, usd } from "../src/ui/figures.ts";
import { pointsOf, scaleOf, unbroken } from "../src/ui/line.ts";
import { fibonacciSphere, project, radiusFor } from "../src/ui/sphere.ts";
import { decimalsOf } from "../src/ui/Trade.tsx";
import { VERDICTS } from "../src/ui/verdict.ts";

describe("verdicts", () => {
  it("can be told apart without colour", () => {
    const all = Object.values(VERDICTS);
    expect(new Set(all.map((v) => v.word)).size).toBe(4);
    expect(new Set(all.map((v) => v.sign)).size).toBe(4);
  });
});

describe("colour", () => {
  it("is written in tokens.css and nowhere else", () => {
    const web = new URL("..", import.meta.url);
    const files = ["app", "src"].flatMap((dir) =>
      readdirSync(new URL(dir, web), { recursive: true, encoding: "utf8" })
        .filter((f) => /\.(css|tsx?)$/.test(f) && f !== "tokens.css")
        .map((f) => `${dir}/${f.replaceAll("\\", "/")}`),
    );
    expect(files).toContain("app/kizui.css");
    // Colours as a stylesheet or a canvas would take them. A private "#x" field is not one.
    const coloured = files.filter((f) => /#[0-9a-f]{3,8}\b|\b(rgb|hsl|oklch|lab)a?\(/i.test(readFileSync(new URL(f, web), "utf8")));
    expect(coloured).toEqual([]);
  });
});

describe("lattice", () => {
  const box: Box = { width: 1440, top: 30, bottom: 930 };

  it("keeps every line inside the box, edge to edge", () => {
    for (const f of FAMILIES) {
      const [first, last] = lineRange(f, box);
      expect(last - first).toBeGreaterThan(40);
      for (let k = first; k <= last; k++) {
        for (const t of lineSpan(f, k, box) ?? []) {
          const x = k * GAP * f.nx + t * f.dx;
          const y = k * GAP * f.ny + t * f.dy;
          const toEdge = Math.min(Math.abs(x), Math.abs(x - box.width), Math.abs(y - box.top), Math.abs(y - box.bottom));
          expect(toEdge).toBeLessThan(1e-6);
        }
      }
      expect(lineSpan(f, last + 1, box)).toBeNull();
      expect(lineSpan(f, first - 1, box)).toBeNull();
    }
  });

  it("falls off from one to nothing", () => {
    expect([falloff(0, 160), falloff(80, 160), falloff(160, 160), falloff(500, 160)]).toEqual([1, 0.5, 0, 0]);
  });
});

describe("dots", () => {
  it("start and end the loop with the mark whole, and part it in between", () => {
    for (const half of ["left", "right"] as const) {
      expect([apart(half, 0), apart(half, 9), apart(half, LOOP)]).toEqual([0, 1, 0]);
    }
  });

  it("each take their turn somewhere between the start and the end of a change", () => {
    for (let row = 0; row < 60; row++) {
      for (let column = 0; column < 200; column++) {
        const turn = turnOf(column, row);
        expect(turn >= 0 && turn < 1).toBe(true);
      }
    }
  });

  it("come in a few sizes, from none to full", () => {
    expect([sizeOf(0), sizeOf(0.1), sizeOf(1), sizeOf(1.2)]).toEqual([0, 0, 1, 1]);
    expect(new Set(Array.from({ length: 101 }, (_, i) => sizeOf(i / 100))).size).toBe(5);
  });
});

describe("ring", () => {
  it("places every stock on the unit sphere, facing outwards", () => {
    for (const n of [1, 2, 71]) {
      const places = fibonacciSphere(n);
      expect(places).toHaveLength(n);
      for (const p of places) {
        expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(1, 10);
        // Turning by -lon and then by the latitude brings the card to face the viewer.
        const front = project(p, 100, -p.lon, 0);
        expect(front.x).toBeCloseTo(0, 8);
        expect(front.z).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("takes its radius from the shorter axis, within limits", () => {
    expect(radiusFor(1440, 900)).toBeCloseTo(414);
    expect(radiusFor(390, 844)).toBeCloseTo(202.8);
    expect(radiusFor(320, 568)).toBeCloseTo(153.6);
    expect(radiusFor(200, 200)).toBe(108);
    expect(radiusFor(4000, 4000)).toBe(480);
  });
});

describe("figures", () => {
  it("cuts instead of rounding up, and never shrinks a loss", () => {
    expect(usd("150.999999999999999999")).toBe("$150.99");
    expect(usd("-4.311", 2, true)).toBe("-$4.32");
    expect(usd("-4.31", 2, true)).toBe("-$4.31");
    expect(usd("4.319", 2, true)).toBe("+$4.31");
    expect(gasUsd("0.006632")).toBe("$0.006632");
    expect([usd(null), bps(null), amount(null)]).toEqual([null, null, null]);
  });

  it("prints spreads and fee tiers", () => {
    expect([bps("-60"), bps("27550"), bps("0"), bps("4", false)]).toEqual(["-60 bps", "+27,550 bps", "0 bps", "4 bps"]);
    expect([feeTier(100), feeTier(500), feeTier(10000)]).toEqual(["0.01%", "0.05%", "1%"]);
  });
});

describe("history line", () => {
  const reading = (minute: number, netSpreadBps: string | null) =>
    ({ takenAt: new Date(Date.UTC(2026, 0, 5, 15, minute)).toISOString(), netSpreadBps }) as History["readings"][number];

  it("breaks where a snapshot is missing and where a spread was not read", () => {
    const runs = unbroken(pointsOf({ hourly: [], readings: [reading(0, "5"), reading(5, "-3"), reading(10, null), reading(15, "1"), reading(30, "2")] }));
    expect(runs.map((r) => r.map((p) => p.bps))).toEqual([[5, -3], [1], [2]]);
  });

  it("always has zero inside the plot", () => {
    for (const values of [["5", "9"], ["-5", "-9"], ["0", "0"]]) {
      const { y } = scaleOf(pointsOf({ hourly: [], readings: values.map((v, i) => reading(i * 5, v)) }));
      expect(y(0)).toBeGreaterThan(0);
      expect(y(0)).toBeLessThan(100);
    }
  });
});

describe("decimalsOf", () => {
  it("reads a token's decimals from one amount written both ways", () => {
    expect(decimalsOf("100.25", "100250000")).toBe(6);
    expect(decimalsOf("0.641642396790831508", "641642396790831508")).toBe(18);
    expect(decimalsOf("7", "7")).toBe(0);
  });

  it("refuses two amounts that differ", () => {
    expect(() => decimalsOf("100", "99000000")).toThrow();
  });
});
