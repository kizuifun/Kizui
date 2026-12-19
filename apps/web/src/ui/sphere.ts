/*
 * The ball's geometry. Screen axes as CSS has them: x right, y down, z toward
 * the viewer. Angles in degrees.
 */

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
export const DEG = 180 / Math.PI;

/** How far the viewer stands from the centre, in radii. */
const VIEWER = 3.2;
/** A point deeper than this, in radii, is behind the edge of the ball. */
export const HORIZON = 1 / VIEWER;

export interface Place {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly lat: number;
  readonly lon: number;
}

export interface Spot {
  readonly x: number;
  readonly y: number;
  /** 1 nearest the viewer, HORIZON at the edge of the ball, -1 at its back. */
  readonly z: number;
}

/** A point of the unit sphere, y up. */
export function placeAt(lat: number, lon: number): Place {
  const ring = Math.cos(lat / DEG);
  return { x: ring * Math.sin(lon / DEG), y: Math.sin(lat / DEG), z: ring * Math.cos(lon / DEG), lat, lon };
}

/** `n` points spread evenly over the unit sphere. */
export function fibonacciSphere(n: number): Place[] {
  return Array.from({ length: n }, (_, i) => {
    // Half a step in from either pole, so that no card sits on one.
    const y = 1 - ((i + 0.5) / n) * 2;
    return placeAt(Math.asin(y) * DEG, ((i * GOLDEN * DEG + 180) % 360) - 180);
  });
}

/** The radius of a ball that fits a stage, with room for the cards at its edge. */
export function radiusFor(width: number, height: number): number {
  return Math.max(96, Math.min(400, (Math.min(width, height) / 2 - 20) * Math.sqrt(1 - HORIZON ** 2)));
}

/** The radius of the ball's outline, which perspective makes a little larger than the ball. */
export const outlineOf = (r: number): number => r / Math.sqrt(1 - HORIZON ** 2);

/** The camera: turns the ball about its own axis by `yaw`, then tips its north toward the viewer by `pitch`. */
export function cameraFor(r: number, yaw: number, pitch: number): (p: Place) => Spot {
  const [sinYaw, cosYaw] = [Math.sin(yaw / DEG), Math.cos(yaw / DEG)];
  const [sinPitch, cosPitch] = [Math.sin(pitch / DEG), Math.cos(pitch / DEG)];
  return (p) => {
    const toward = p.z * cosYaw - p.x * sinYaw;
    const z = p.y * sinPitch + toward * cosPitch;
    const size = (r * VIEWER) / (VIEWER - z);
    return { x: (p.x * cosYaw + p.z * sinYaw) * size, y: (toward * sinPitch - p.y * cosPitch) * size, z };
  };
}

/** The same direction as `to`, reached from `from` without going the long way round. */
export const nearestTurn = (from: number, to: number): number => from + ((((to - from) % 360) + 540) % 360) - 180;

const STEP = 6;
const lines = (from: number, to: number, step: number) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
/** Meridians and parallels, every 30 degrees. */
const GRID: ReadonlyArray<readonly Place[]> = [
  ...lines(0, 330, 30).map((lon) => lines(-90, 90, STEP).map((lat) => placeAt(lat, lon))),
  ...lines(-60, 60, 30).map((lat) => lines(0, 360, STEP).map((lon) => placeAt(lat, lon))),
];

/** The near half of the grid, as an SVG path around the centre. */
export function gridPath(see: (p: Place) => Spot): string {
  let d = "";
  for (const line of GRID) {
    let drawing = false;
    for (const p of line) {
      const { x, y, z } = see(p);
      const near = z >= HORIZON;
      if (near) d += `${drawing ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
      drawing = near;
    }
  }
  return d;
}
