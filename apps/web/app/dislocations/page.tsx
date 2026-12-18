import type { Metadata } from "next";
import { Dislocations } from "../../src/ui/Dislocations.tsx";
import { Lattice } from "../../src/ui/Lattice.tsx";

export const metadata: Metadata = { title: "Dislocations" };

export default function DislocationsPage() {
  return (
    <>
      <Lattice still />
      <Dislocations />
    </>
  );
}
