"use client";

import { useEffect, useRef } from "react";
import { apart, hash, LOOP, sizeOf, turnOf } from "./dots.ts";
import { sleep, useReducedMotion, wake } from "./frame.ts";
import { MARK } from "./Mark.tsx";

/** The mark's own units. */
const CENTRE = 464;
const SPAN = 862;
/** How much of the canvas height the whole mark takes. */
const FILL = 0.86;

const COLUMN = 6;
const ROW = 10;
const RADIUS = 4;

const TURN = (2 * Math.PI) / LOOP;
const ROLL = 0.045;
const FRONT = 0.12;
const JUMPS_A_SECOND = 7;

/**
 * The mark as a wall of dots. Its two halves stand apart, reach for each other,
 * and change over dot by dot into the whole. Drawn once, whole, when motion is
 * not welcome.
 */
export function Meet() {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d");
    // One pixel for each dot. Red holds the left half and green the right, so one picture carries both.
    const whole = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const split = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!ctx || !whole || !split) return;
    const green = getComputedStyle(document.documentElement).getPropertyValue("--forest").trim();

    const [bottom, middle, chevron, top] = MARK.split(/(?=M)/).map((d) => new Path2D(d));
    const left = new Path2D();
    for (const piece of [bottom, middle, top]) left.addPath(piece!);
    const right = chevron!;

    // Each half is brightest where it meets the other and fades towards its far end.
    const fade = (from: number, to: number, colour: string) => {
      const gradient = split.createLinearGradient(from, 0, to, 0);
      gradient.addColorStop(0, "black");
      gradient.addColorStop(1, colour);
      return gradient;
    };
    const leftFill = fade(-190, 560, "red");
    const rightFill = fade(1180, 720, "lime");

    let width = 0;
    let height = 0;
    let columns = 0;
    let rows = 0;
    let turns = new Float32Array(0);
    let t = 0;

    const measure = () => {
      const ratio = Math.min(devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = green;
      columns = Math.ceil(width / COLUMN);
      rows = Math.ceil(height / ROW);
      for (const field of [whole, split]) {
        field.canvas.width = columns;
        field.canvas.height = rows;
      }
      turns = Float32Array.from({ length: columns * rows }, (_, k) => turnOf(k % columns, Math.floor(k / columns)));
    };

    const paint = (field: CanvasRenderingContext2D, half: Path2D, fill: CanvasGradient, shift: number, roll: number, grow: number) => {
      const scale = ((height * FILL) / SPAN) * grow;
      field.setTransform(1 / COLUMN, 0, 0, 1 / ROW, 0, 0);
      field.translate(width / 2 + shift, height / 2);
      field.rotate(roll);
      field.scale(scale, scale);
      field.translate(-CENTRE, -CENTRE);
      field.globalCompositeOperation = "lighter";
      field.fillStyle = fill;
      field.fill(half);
    };

    const read = (field: CanvasRenderingContext2D, draw: () => void) => {
      field.setTransform(1, 0, 0, 1, 0, 0);
      field.globalCompositeOperation = "source-over";
      field.fillStyle = "black";
      field.fillRect(0, 0, columns, rows);
      draw();
      return field.getImageData(0, 0, columns, rows).data;
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      if (columns === 0 || rows === 0) return;

      const a = t * TURN;
      const size = height * FILL;
      // As far apart as the screen allows, but never so far that they stop belonging together.
      const away = Math.min(size * 0.72, width / 2 - size * 0.36);
      const reach = (phase: number) => away - size * (0.07 + 0.07 * Math.sin(a * 2 + phase));
      const breath = (phase: number) => 1 + 0.04 * Math.sin(a + 0.9 + phase);

      const joined = read(whole, () => {
        paint(whole, left, leftFill, 0, 0, 1);
        paint(whole, right, rightFill, 0, 0, 1);
      });
      const parted = read(split, () => {
        paint(split, left, leftFill, -reach(0), ROLL * Math.sin(a + 2.1), breath(0));
        paint(split, right, rightFill, reach(0.8), ROLL * Math.sin(a + 2.1), breath(Math.PI));
      });

      const gone = [apart("left", t), apart("right", t)] as const;
      const beat = Math.floor(t * JUMPS_A_SECOND);

      ctx.beginPath();
      for (let j = 0; j < rows; j++) {
        const jump = !reduced && hash(j, beat) > 0.975 ? Math.round((hash(beat, j) - 0.5) * 8) : 0;
        const y = (j + 0.5) * ROW;
        for (let i = 0; i < columns; i++) {
          const turn = turns[j * columns + i]!;
          const from = (j * columns + Math.min(columns - 1, Math.max(0, i - jump))) * 4;
          let bright = 0;
          for (const half of [0, 1] as const) {
            const m = gone[half];
            let v = (turn < m ? parted : joined)[from + half]! / 255;
            if (v === 0) continue;
            const behind = Math.abs(turn - m);
            if (m > 0.001 && m < 0.999 && behind < FRONT) v *= (behind / FRONT) * (hash(i + beat, j) > 0.4 ? 1 : 0.3);
            bright = Math.max(bright, v);
          }
          if (bright === 0) continue;
          const r = RADIUS * sizeOf(bright * (0.88 + 0.12 * Math.sin(t * 3.2 + turn * 40)));
          if (r === 0) continue;
          const x = (i + 0.5) * COLUMN;
          ctx.moveTo(x, y - r);
          ctx.lineTo(x + r, y);
          ctx.lineTo(x, y + r);
          ctx.lineTo(x - r, y);
          ctx.closePath();
        }
      }
      ctx.fill();
    };

    const onResize = () => {
      measure();
      draw();
    };
    onResize();
    addEventListener("resize", onResize);
    if (reduced) return () => removeEventListener("resize", onResize);

    const step = (dt: number) => {
      t = (t + dt / 1000) % LOOP;
      draw();
      return true;
    };
    const watch = new IntersectionObserver(([entry]) => (entry!.isIntersecting ? wake(step) : sleep(step)));
    watch.observe(canvas);
    return () => {
      watch.disconnect();
      sleep(step);
      removeEventListener("resize", onResize);
    };
  }, [reduced]);

  return <canvas ref={ref} className="meet" aria-hidden="true" />;
}
