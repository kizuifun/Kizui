import type { History } from "./data.ts";

/*
 * Where the history line goes. Positions on a screen are ordinary numbers;
 * every figure that is printed comes from the API's own text.
 */

const HOUR_MS = 3_600_000;
/** Past these, a snapshot is missing in between and the line is broken instead of guessed. */
const READING_GAP_MS = 450_000;
const HOURLY_GAP_MS = 1.5 * HOUR_MS;

export interface Point {
  readonly at: string;
  /** Milliseconds, for the position. */
  readonly t: number;
  /** Basis points. */
  readonly bps: number;
  /** The API's own text of the same figure. */
  readonly text: string;
  readonly hourly: boolean;
}

/** Stored readings with a spread, oldest first. An hour that was rolled up stands at its middle, at its mean. */
export function pointsOf(history: Pick<History, "hourly" | "readings">): Point[] {
  const points: Point[] = [];
  for (const h of history.hourly) {
    if (h.meanNetSpreadBps === null) continue;
    const t = Date.parse(h.hourStart) + HOUR_MS / 2;
    points.push({ at: new Date(t).toISOString(), t, bps: Number(h.meanNetSpreadBps), text: h.meanNetSpreadBps, hourly: true });
  }
  for (const r of history.readings) {
    if (r.netSpreadBps === null) continue;
    points.push({ at: r.takenAt, t: Date.parse(r.takenAt), bps: Number(r.netSpreadBps), text: r.netSpreadBps, hourly: false });
  }
  return points;
}

/** Splits the points wherever a snapshot is missing. */
export function unbroken<P extends Pick<Point, "t" | "hourly">>(points: readonly P[]): P[][] {
  const runs: P[][] = [];
  points.forEach((p, i) => {
    const before = points[i - 1];
    const gap = before && (before.hourly || p.hourly) ? HOURLY_GAP_MS : READING_GAP_MS;
    if (before && p.t - before.t <= gap) runs.at(-1)!.push(p);
    else runs.push([p]);
  });
  return runs;
}

/** The plot is 100 by 100. Zero is always inside it, because crossing zero is the question. */
export function scaleOf(points: readonly Point[]) {
  const values = points.map((p) => p.bps);
  const top = Math.max(0, ...values);
  const bottom = Math.min(0, ...values);
  const room = (top - bottom || 2) * 0.08;
  const [high, low] = [top + room, bottom - room];
  const first = points[0]!.t;
  const span = points.at(-1)!.t - first;
  return {
    x: (p: Point) => (span === 0 ? 50 : ((p.t - first) / span) * 100),
    y: (bps: number) => ((high - bps) / (high - low)) * 100,
  };
}

interface Price {
  /** For the position. null where no price was read. */
  readonly value: number | null;
  /** The API's own text of the same price. */
  readonly text: string | null;
}

export interface PricePoint {
  readonly at: string;
  readonly t: number;
  readonly hourly: false;
  /** Per share, after every cost. */
  readonly chain: Price;
  readonly wall: Price;
}

const priceOf = (text: string | null): Price => ({ text, value: text === null ? null : Number(text) });

/** Stored readings with at least one price, oldest first. An hour that was rolled up keeps no price. */
export function pricesOf({ readings }: Pick<History, "readings">): PricePoint[] {
  return readings
    .filter((r) => r.netPricePerShare !== null || r.wallStPrice !== null)
    .map((r) => ({ at: r.takenAt, t: Date.parse(r.takenAt), hourly: false, chain: priceOf(r.netPricePerShare), wall: priceOf(r.wallStPrice) }));
}

/** The plot is 100 by 100 and runs from the lowest price to the highest, with a little room. null without a price. */
export function priceScaleOf(points: readonly PricePoint[]) {
  const prices = points.flatMap((p) => [p.chain, p.wall]).filter((p): p is { value: number; text: string } => p.value !== null);
  if (prices.length === 0) return null;
  const highest = prices.reduce((a, b) => (b.value > a.value ? b : a));
  const lowest = prices.reduce((a, b) => (b.value < a.value ? b : a));
  const room = (highest.value - lowest.value || highest.value || 1) * 0.08;
  const [high, low] = [highest.value + room, lowest.value - room];
  const first = points[0]!.t;
  const span = points.at(-1)!.t - first;
  return {
    highest,
    lowest,
    x: (p: Pick<PricePoint, "t">) => (span === 0 ? 50 : ((p.t - first) / span) * 100),
    y: (value: number) => ((high - value) / (high - low)) * 100,
  };
}

/** An SVG path through one value of every point, broken where a snapshot or the value is missing. */
export function pathOf<P extends Pick<Point, "t" | "hourly">>(points: readonly P[], of: (p: P) => number | null, x: (p: P) => number, y: (value: number) => number): string {
  return (
    unbroken(points.filter((p) => of(p) !== null))
      // A reading on its own is drawn as a short dash, or it would not show at all.
      .map((run) => (run.length === 1 ? `M${x(run[0]!) - 0.2} ${y(of(run[0]!)!)}h.4` : `M${run.map((p) => `${x(p)} ${y(of(p)!)}`).join("L")}`))
      .join("")
  );
}
