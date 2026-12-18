/*
 * The ring's geometry. Screen axes as CSS has them: x right, y down, z toward
 * the viewer. Angles in degrees.
 */

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const DEG = 180 / Math.PI;

/** The same number is the stage's `perspective` in site.css. */
const PERSPECTIVE = 1200;
/** How far in front of the centre the headline stands, as a share of the radius. */
export const HEADLINE_DEPTH = 0.62;

export interface Place {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly lat: number;
  readonly lon: number;
}

/** `n` points spread evenly over a unit sphere, y up. */
export function fibonacciSphere(n: number): Place[] {
  return Array.from({ length: n }, (_, i) => {
    const y = n === 1 ? 0 : 1 - (i / (n - 1)) * 2;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * GOLDEN;
    const x = Math.cos(theta) * rad;
    const z = Math.sin(theta) * rad;
    return { x, y, z, lat: Math.asin(y) * DEG, lon: Math.atan2(x, z) * DEG };
  });
}

export function cardTransform(p: Place, r: number): string {
  return `translate3d(${p.x * r}px, ${-p.y * r}px, ${p.z * r}px) rotateY(${p.lon}deg) rotateX(${p.lat}deg)`;
}

/** The radius for a screen, from its shorter axis. */
export function radiusFor(width: number, height: number): number {
  const [hr, wr] = width <= 380 ? [0.38, 0.48] : width <= 640 ? [0.42, 0.52] : [0.46, 0.58];
  return Math.max(108, Math.min(480, height * hr, width * wr));
}

/** Where a point ends up after rotateY(yaw) rotateX(pitch), and how much perspective enlarges it. */
export function project(p: Place, r: number, yaw: number, pitch: number) {
  const sinYaw = Math.sin(yaw / DEG);
  const cosYaw = Math.cos(yaw / DEG);
  const sinPitch = Math.sin(pitch / DEG);
  const cosPitch = Math.cos(pitch / DEG);
  const y = -p.y * r * cosPitch - p.z * r * sinPitch;
  const back = -p.y * r * sinPitch + p.z * r * cosPitch;
  const z = -p.x * r * sinYaw + back * cosYaw;
  const scale = PERSPECTIVE / (PERSPECTIVE - z);
  return { x: (p.x * r * cosYaw + back * sinYaw) * scale, y: y * scale, z, scale };
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * The angle to start at: the one where the cards nearer than the headline hide
 * the least of it. In every other way the ring looks alike from all sides.
 */
export function clearestAngle(places: readonly Place[], r: number, headline: Size, card: Size): { yaw: number; pitch: number } {
  const depth = r * HEADLINE_DEPTH;
  const enlarged = PERSPECTIVE / (PERSPECTIVE - depth);
  const overlap = (center: number, size: number, half: number) =>
    Math.max(0, Math.min(half, center + size / 2) - Math.max(-half, center - size / 2));
  let best = { yaw: 0, pitch: 0, hidden: Infinity };
  for (let pitch = -28; pitch <= 28; pitch += 2) {
    for (let yaw = 0; yaw < 360; yaw += 2) {
      let hidden = 0;
      for (const p of places) {
        const at = project(p, r, yaw, pitch);
        if (at.z < depth) continue;
        hidden +=
          overlap(at.x, card.width * at.scale, (headline.width * enlarged) / 2) *
          overlap(at.y, card.height * at.scale, (headline.height * enlarged) / 2);
      }
      if (hidden < best.hidden) best = { yaw, pitch, hidden };
    }
  }
  return { yaw: best.yaw, pitch: best.pitch };
}
