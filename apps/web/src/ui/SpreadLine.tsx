"use client";

import { useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import type { History } from "./data.ts";
import { newYork } from "./figures.ts";
import { pointsOf, scaleOf, unbroken } from "./line.ts";

const MOST_ROWS = 100;

const signed = (text: string) => `${/^-|^[0.]+$/.test(text) ? "" : "+"}${text} bps`;
const at = (percent: number) => ({ "--at": `${percent}%` }) as CSSProperties;

/** Net spread over time, with the zero rule across it. Below the rule, the stock was cheaper than Wall Street. */
export function SpreadLine({ history }: { history: History }) {
  const points = useMemo(() => pointsOf(history), [history]);
  const [near, setNear] = useState<number | null>(null);
  if (points.length === 0) return null;

  const { x, y } = scaleOf(points);
  const line = unbroken(points)
    // A reading on its own is drawn as a short dash, or it would not show at all.
    .map((run) => (run.length === 1 ? `M${x(run[0]!) - 0.2} ${y(run[0]!.bps)}h.4` : `M${run.map((p) => `${x(p)} ${y(p.bps)}`).join("L")}`))
    .join("");
  const zero = y(0);
  const highest = points.reduce((a, b) => (b.bps > a.bps ? b : a));
  const lowest = points.reduce((a, b) => (b.bps < a.bps ? b : a));
  const shown = points[near ?? points.length - 1] ?? points.at(-1)!;

  const follow = (e: PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    const share = ((e.clientX - box.left) / box.width) * 100;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(x(p) - share) < Math.abs(x(points[best]!) - share)) best = i;
    });
    setNear(best);
  };

  return (
    <figure className="chart">
      <figcaption>
        <span>{near === null ? "Newest reading" : shown.hourly ? "Mean of the hour" : "Reading"}</span>
        <output className="figure">{signed(shown.text)}</output>
        <span className="dim figure">{newYork(shown.at)} New York</span>
      </figcaption>
      <div className="plot" onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setNear(null)}>
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={`Net spread from ${newYork(points[0]!.at)} to ${newYork(points.at(-1)!.at)}. Highest ${signed(highest.text)}, lowest ${signed(lowest.text)}.`}
        >
          <path className="zero" d={`M0 ${zero}H100`} />
          <path className="spread" d={line} />
          {near !== null && <path className="hair" d={`M${x(shown)} 0V100`} />}
        </svg>
        {near !== null && <span className="marker" style={{ ...at(x(shown)), "--down": `${y(shown.bps)}%` } as CSSProperties} />}
        {highest.bps > 0 && (
          <span className="y figure" style={at(y(highest.bps))}>
            {signed(highest.text)}
          </span>
        )}
        <span className="y figure rule" style={at(zero)}>
          0 bps
        </span>
        {lowest.bps < 0 && (
          <span className="y figure" style={at(y(lowest.bps))}>
            {signed(lowest.text)}
          </span>
        )}
      </div>
      <div className="x figure dim">
        <span>{newYork(points[0]!.at)}</span>
        <span>{newYork(points.at(-1)!.at)}</span>
      </div>
      <p className="dim">The rule at zero is the Wall Street price. Below it the stock was cheaper on chain. A break in the line is a snapshot that was not taken.</p>
      <details className="as-table">
        <summary>Show the readings as a table</summary>
        <table className="table plain">
          <caption>{points.length > MOST_ROWS ? `The newest ${MOST_ROWS} of ${points.length}.` : "Newest first."} Times are New York.</caption>
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col" className="right">
                Net spread
              </th>
            </tr>
          </thead>
          <tbody>
            {points
              .slice(-MOST_ROWS)
              .reverse()
              .map((p) => (
                <tr key={p.at}>
                  <td className="figure">{newYork(p.at)}</td>
                  <td className="right num-12">{signed(p.text)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
