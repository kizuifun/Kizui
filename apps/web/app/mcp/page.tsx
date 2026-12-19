import type { Metadata } from "next";
import { Lattice } from "../../src/ui/Lattice.tsx";
import { McpTools } from "../../src/ui/McpTools.tsx";
import { Window } from "../../src/ui/Window.tsx";

export const metadata: Metadata = { title: "MCP" };

export default function McpPage() {
  return (
    <>
      {/* Still: a response printed here can hold live prices. */}
      <Lattice still />
      <main className="page">
        <h1>MCP</h1>
        <p className="lead">
          Everything this site shows, for programs. One endpoint speaks JSON-RPC 2.0 at <code>/api/mcp</code>. It needs no key, it only reads, and it
          never signs or sends anything.
        </p>
        <Window title="MCP">
          <McpTools />
        </Window>
      </main>
    </>
  );
}
