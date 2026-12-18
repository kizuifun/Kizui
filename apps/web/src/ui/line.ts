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
export function unbroken(points: readonly Point[]): Point[][] {
  const runs: Point[][] = [];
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
