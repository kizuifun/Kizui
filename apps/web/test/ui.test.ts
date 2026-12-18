import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { falloff, FAMILIES, GAP, lineRange, lineSpan, type Box } from "../src/ui/geometry.ts";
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
