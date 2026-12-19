import { LOGOS } from "./logos.ts";

/** Read beside the ticker or the name it stands for, so it has no text of its own. */
function Tile({ src, letter }: { src: string | null; letter: string }) {
  return (
    <span className="stock-logo" aria-hidden="true">
      {/* Small, already sized and never blown up, so there is nothing to optimise. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="" width={96} height={96} decoding="async" draggable={false} /> : letter}
    </span>
  );
}

/** A stock's own logo. `copy` is a token that only shares the ticker of a real one: it must not wear its logo. */
export function StockLogo({ symbol, copy = false }: { symbol: string; copy?: boolean }) {
  return <Tile src={!copy && LOGOS.has(symbol) ? `/stocks/${symbol}.webp` : null} letter={symbol.charAt(0)} />;
}

export function TokenLogo({ token }: { token: "ETH" | "USDG" }) {
  return <Tile src={`/tokens/${token}.webp`} letter={token.charAt(0)} />;
}
