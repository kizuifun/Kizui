"use client";

import { useSyncExternalStore } from "react";
import { Copy } from "./Copy.tsx";

const never = () => () => {};

/** A command that runs as it stands against the site it is read on. With `body` it posts JSON. */
export function Curl({ path, body }: { path: string; body?: object }) {
  const origin = useSyncExternalStore(never, () => location.origin, () => "");
  const command = body
    ? `curl -sS -X POST '${origin}${path}' \\\n  -H 'Content-Type: application/json' \\\n  -d '${JSON.stringify(body)}'`
    : `curl -sS '${origin}${path}'`;
  return (
    <div className="code">
      <pre tabIndex={0}>
        <code>{command}</code>
      </pre>
      <Copy text={command} what="the command" />
    </div>
  );
}
