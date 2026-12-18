import type { Metadata } from "next";
import { Lattice } from "../../../src/ui/Lattice.tsx";
import { SpreadHistory } from "../../../src/ui/SpreadHistory.tsx";

interface Props {
  readonly params: Promise<{ symbol: string }>;
}

async function symbolOf({ params }: Props): Promise<string> {
  const { symbol } = await params;
  let text = symbol;
  try {
    text = decodeURIComponent(symbol);
  } catch {
    // Not an encoding of anything. The API will say it knows no such stock.
  }
  return text.slice(0, 40).toUpperCase();
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: `${await symbolOf(props)} history` };
}

export default async function HistoryPage(props: Props) {
  const symbol = await symbolOf(props);
  return (
    <>
      <Lattice still />
      <SpreadHistory key={symbol} symbol={symbol} />
    </>
  );
}
