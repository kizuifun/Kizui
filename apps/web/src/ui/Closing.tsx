import type { ReactNode } from "react";
import { Reveal } from "./motion.tsx";

/** The last word of a page, in a box of its own. */
export function Closing({ children }: { children: ReactNode }) {
  return (
    <section className="closing">
      <Reveal>
        <div className="glass">{children}</div>
      </Reveal>
    </section>
  );
}
