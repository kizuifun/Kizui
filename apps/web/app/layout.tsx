import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Header } from "../src/ui/Chrome.tsx";
import { Cursor } from "../src/ui/Cursor.tsx";
import { Footer } from "../src/ui/Footer.tsx";
import "./tokens.css";
import "./kizui.css";
import "./site.css";

export const metadata: Metadata = {
  title: { default: "Kizui", template: "%s, Kizui" },
  description: "What tokenized stocks on Robinhood Chain really cost against Wall Street, after the pool fee, price impact and gas.",
  icons: "/favicon.svg",
};

export const viewport: Viewport = { viewportFit: "cover" };

/** The two weights the first screen uses: the headline and the text. */
const PRELOAD = ["space-grotesk-700", "inter-400"];

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        {PRELOAD.map((font) => (
          <link key={font} rel="preload" as="font" type="font/woff2" href={`/fonts/${font}.woff2`} crossOrigin="anonymous" />
        ))}
      </head>
      <body>
        <div className="guides" aria-hidden="true" />
        <Header />
        {children}
        <Footer />
        <Cursor />
      </body>
    </html>
  );
}
