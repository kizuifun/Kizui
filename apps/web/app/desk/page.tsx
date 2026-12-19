import type { Metadata } from "next";
import { Desk } from "../../src/ui/Desk.tsx";
import { Lattice } from "../../src/ui/Lattice.tsx";

export const metadata: Metadata = { title: "Desk" };

export default async function DeskPage({ searchParams }: { searchParams: Promise<{ symbol?: string | string[]; side?: string | string[] }> }) {
  const { symbol, side } = await searchParams;
  const asked = typeof symbol === "string" && symbol ? symbol.slice(0, 40).toUpperCase() : null;
  return (
    <>
      <Lattice still />
      <Desk key={asked} asked={asked} askedSide={side === "sell" ? "sell" : "buy"} />
    </>
  );
}
