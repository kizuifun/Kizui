"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Failed, Loading, Panel, Select } from "./components.tsx";
import { Copy } from "./Copy.tsx";
import { Curl } from "./Curl.tsx";

const ENDPOINT = "/api/mcp";

interface Property {
  readonly default?: unknown;
  readonly items?: { readonly enum?: readonly string[] };
}
interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: { readonly properties: Readonly<Record<string, Property>> };
}
interface Printed {
  readonly status: string;
  readonly text: string;
}

async function post(body: object): Promise<Response> {
  return fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Arguments that work: the schema's own defaults, and a stock the server itself lists. */
function example(tool: Tool, tools: readonly Tool[]): Record<string, unknown> {
  const symbol = tools.flatMap((t) => t.inputSchema.properties.symbols?.items?.enum ?? [])[0];
  const known: Record<string, unknown> = { usdSize: 2500, ...(symbol && { symbol, symbols: [symbol] }) };
  const args: Record<string, unknown> = {};
  for (const [name, property] of Object.entries(tool.inputSchema.properties)) {
    const value = property.default ?? known[name];
    if (value !== undefined) args[name] = value;
  }
  return args;
}

export function McpTools() {
  const [attempt, setAttempt] = useState(0);
  const [listed, setListed] = useState<{ attempt: number; tools: readonly Tool[] | null; error: string } | null>(null);

  useEffect(() => {
    let live = true;
    post({ jsonrpc: "2.0", id: 1, method: "tools/list" })
      .then(async (res) => {
        const answer = (await res.json()) as { result?: { tools: Tool[] }; error?: { message: string } };
        if (!answer.result) throw new Error(answer.error?.message ?? `HTTP ${res.status}`);
        return { tools: answer.result.tools, error: "" };
      })
      .catch((err: unknown) => ({ tools: null, error: reason(err) }))
      .then((outcome) => live && setListed({ attempt, ...outcome }));
    return () => {
      live = false;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  if (listed?.attempt !== attempt) return <Loading what="the tool list" rows={6} />;
  if (!listed.tools) {
    return (
      <Failed title="The tool list did not load" onRetry={retry}>
        {listed.error}
      </Failed>
    );
  }
  return <Loaded tools={listed.tools} />;
}

function Loaded({ tools }: { tools: readonly Tool[] }) {
  return (
    <div className="stack">
      <h2 id="tools">Tools</h2>
      {tools.map((tool) => (
        <Panel key={tool.name} caption={tool.name}>
          <p>{tool.description}</p>
          <details>
            <summary>Input schema</summary>
            <div className="code">
              <pre tabIndex={0}>
                <code>{JSON.stringify(tool.inputSchema, null, 2)}</code>
              </pre>
            </div>
          </details>
        </Panel>
      ))}
      <h2 id="run">Run one</h2>
      <Runner tools={tools} />
    </div>
  );
}

function Runner({ tools }: { tools: readonly Tool[] }) {
  const [name, setName] = useState(tools[0]!.name);
  const [args, setArgs] = useState(() => JSON.stringify(example(tools[0]!, tools), null, 2));
  const [running, setRunning] = useState(false);
  const [printed, setPrinted] = useState<Printed | null>(null);

  let parsed: unknown;
  let problem = "";
  try {
    parsed = JSON.parse(args);
  } catch (err) {
    problem = reason(err);
  }
  const request = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: parsed } };

  const choose = (next: string) => {
    setName(next);
    setArgs(JSON.stringify(example(tools.find((t) => t.name === next)!, tools), null, 2));
    setPrinted(null);
  };

  const run = async () => {
    setRunning(true);
    setPrinted(null);
    const started = performance.now();
    try {
      const res = await post(request);
      const body = await res.text();
      const took = `HTTP ${res.status} in ${Math.round(performance.now() - started)} ms`;
      let text = body;
      try {
        text = JSON.stringify(JSON.parse(body), null, 2);
      } catch {
        // Not JSON. Print it as it came.
      }
      setPrinted({ status: took, text });
    } catch (err) {
      setPrinted({ status: "No answer", text: reason(err) });
    }
    setRunning(false);
  };

  return (
    <>
      <div className="runner">
        <Select label="Tool" value={name} onChange={(e) => choose(e.target.value)}>
          {tools.map((t) => (
            <option key={t.name}>{t.name}</option>
          ))}
        </Select>
        <div className="field">
          <label htmlFor="arguments">Arguments, as JSON</label>
          <textarea
            id="arguments"
            rows={7}
            spellCheck={false}
            value={args}
            onChange={(e) => setArgs(e.target.value)}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? "arguments-note" : undefined}
          />
          {problem && (
            <span id="arguments-note" className="note wrong">
              This is not valid JSON. {problem}
            </span>
          )}
        </div>
        <div className="line">
          <Button primary onClick={() => void run()} disabled={running || problem !== ""}>
            {running ? "Running" : "Run"}
          </Button>
        </div>
      </div>
      <div aria-live="polite">
        {running && <Loading what="the response" rows={3} />}
        {printed && (
          <Panel caption={`Response, ${printed.status}`}>
            <div className="code">
              <pre tabIndex={0}>
                <code>{printed.text}</code>
              </pre>
              <Copy text={printed.text} what="the response" />
            </div>
          </Panel>
        )}
      </div>
      {!problem && (
        <>
          <p>The same call from a terminal:</p>
          <Curl path={ENDPOINT} body={request} />
        </>
      )}
    </>
  );
}
