"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/** One "id heading" line for each h2 on the page. A string, so that React can tell it has not changed. */
const read = () => [...document.querySelectorAll("main h2[id]")].map((h) => `${h.id} ${h.textContent}`).join("\n");

/** The contents of the page, from its h2 elements. */
export function Toc() {
  const lines = useSyncExternalStore(never, read, () => "");
  return (
    <nav className="toc" aria-label="On this page">
      {lines !== "" && (
        <ul>
          {lines.split("\n").map((line) => {
            const [id, ...words] = line.split(" ");
            return (
              <li key={id}>
                <a href={`#${id}`}>{words.join(" ")}</a>
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}
