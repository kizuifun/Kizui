"use client";

import { useState } from "react";

const SAY = { idle: "Copy", done: "Copied", failed: "Select and copy" } as const;

/** Copies `text`. `what` says which one to a screen reader: "Copy the USDG address". */
export function Copy({ text, what }: { text: string; what: string }) {
  const [state, setState] = useState<keyof typeof SAY>("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2000);
  };
  return (
    <button type="button" className="copy" onClick={() => void copy()} aria-live="polite" aria-label={`${SAY[state]} ${what}`}>
      {SAY[state]}
    </button>
  );
}
