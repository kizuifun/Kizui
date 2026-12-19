import { count, newYork } from "./figures.ts";
import type { Answer } from "./useApi.ts";

export const SESSION = { PRE_MARKET: "before the open", REGULAR: "market open", AFTER_HOURS: "after hours", CLOSED: "market closed" } as const;

/** Where the figures above it came from and how old they are. Every figure on the site has one nearby. */
export function AsOf({ from: { meta, error } }: { from: Answer<unknown> }) {
  if (meta?.blockNumber == null) return null;
  return (
    <p className="as-of">
      <span>
        {meta.takenAt ? `Snapshot of ${newYork(meta.takenAt)} New York: block` : "Block"} {count(meta.blockNumber)}
        {meta.rpc && `, read from ${meta.rpc}`}.
      </span>{" "}
      {meta.equityAt && meta.equitySession && (
        <span>
          Wall Street prices from {meta.equitySource}, {newYork(meta.equityAt)} New York, {SESSION[meta.equitySession]}.
        </span>
      )}{" "}
      {error && <span className="stale">The last refresh failed, so these are older figures. {error.message}</span>}
    </p>
  );
}
