import type { Metadata } from "next";
import { Lattice } from "../../src/ui/Lattice.tsx";
import { SpreadHistory } from "../../src/ui/SpreadHistory.tsx";

export const metadata: Metadata = { title: "History" };

/** Where the menu leads: the same page before a stock is chosen. */
export default function HistoryIndex() {
  return (
    <>
      <Lattice still />
      <SpreadHistory symbol={null} />
    </>
  );
}
