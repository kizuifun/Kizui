import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Cursor } from "../src/ui/Cursor.tsx";
import "./tokens.css";
import "./kizui.css";

export const metadata: Metadata = {
  title: "Kizui",
};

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
        {children}
        <Cursor />
      </body>
    </html>
  );
}
