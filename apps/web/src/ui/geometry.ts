/*
 * The lattice: two families of parallel lines, 45 and 135 degrees, GAP apart.
 * Line k of a family is every point p with p·n = k·GAP. Along it, the lines of
 * the other family cross at every multiple of GAP, so a segment between two
 * crossings is [j·GAP, (j+1)·GAP].
 */

export const GAP = 34;
const S = Math.SQRT1_2;

export interface Family {
  /** Unit vector along the lines. */
  readonly dx: number;
  readonly dy: number;
  /** Unit vector across them. */
  readonly nx: number;
  readonly ny: number;
}

export const FAMILIES: readonly [Family, Family] = [
  { dx: S, dy: S, nx: S, ny: -S },
  { dx: S, dy: -S, nx: S, ny: S },
];

/** The box to cover: the viewport, moved down by however far the lattice has shifted up. */
export interface Box {
  readonly width: number;
  readonly top: number;
  readonly bottom: number;
}

/** The first and last line of a family that touch the box. */
export function lineRange(f: Family, box: Box): [number, number] {
  const across = [0, box.width].flatMap((x) => [box.top, box.bottom].map((y) => (x * f.nx + y * f.ny) / GAP));
  return [Math.ceil(Math.min(...across)), Math.floor(Math.max(...across))];
}

/** Where line k enters and leaves the box, as distances along it, or null when it misses. */
export function lineSpan(f: Family, k: number, box: Box): [number, number] | null {
  const clip = (origin: number, d: number, lo: number, hi: number) => {
    const a = (lo - origin) / d;
    const b = (hi - origin) / d;
    return a < b ? [a, b] : [b, a];
  };
  const [x0, x1] = clip(k * GAP * f.nx, f.dx, 0, box.width) as [number, number];
  const [y0, y1] = clip(k * GAP * f.ny, f.dy, box.top, box.bottom) as [number, number];
  const from = Math.max(x0, y0);
  const to = Math.min(x1, y1);
  return to > from ? [from, to] : null;
}

/** 1 at the pointer, 0 at `reach`, with no edge at either end. */
export function falloff(distance: number, reach: number): number {
  const t = Math.max(0, 1 - distance / reach);
  return t * t * (3 - 2 * t);
}
