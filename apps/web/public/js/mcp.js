import { copyButton, curl } from "./copy.js";
import { fill, h } from "./dom.js";
import { button, failed, loading, panel, select } from "./parts.js";

const ENDPOINT = "/api/mcp";

/**
 * @typedef {object} Tool
 * @property {string} name
 * @property {string} description
 * @property {{ properties:Record<string, { default?:unknown, items?:{ enum?:string[] } }> }} inputSchema
 */

/** @param {object} body */
const post = (body) => fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const reason = (err) => (err instanceof Error ? err.message : String(err));
const pretty = (value) => JSON.stringify(value, null, 2);

/**
 * Arguments that work: the schema's own defaults, and a stock the server itself lists.
 * @param {Tool} tool
 * @param {Tool[]} tools
 * @returns {string}
 */
function example(tool, tools) {
  const symbol = tools.flatMap((t) => t.inputSchema.properties.symbols?.items?.enum ?? [])[0];
  const known = { usdSize: 2500, ...(symbol && { symbol, symbols: [symbol] }) };
  const args = {};
  for (const [name, property] of Object.entries(tool.inputSchema.properties)) {
    const value = property.default ?? known[name];
    if (value !== undefined) args[name] = value;
  }
  return pretty(args);
}

const code = (text) => h("pre", { tabindex: "0" }, h("code", null, text));

const body = document.querySelector(".window-body");

async function list() {
  fill(body, loading("the tool list", 6));
  try {
    const res = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const answer = await res.json();
    if (!answer.result) throw new Error(answer.error?.message ?? `HTTP ${res.status}`);
    const { tools } = answer.result;
    const runner = h("div", { class: "stack" });
    fill(
      body,
      h(
        "div",
        { class: "stack", key: "tools" },
        h("h2", { id: "tools" }, "Tools"),
        tools.map((tool) => panel(tool.name, h("p", null, tool.description), h("details", null, h("summary", null, "Input schema"), h("div", { class: "code" }, code(pretty(tool.inputSchema)))))),
        h("h2", { id: "run" }, "Run one"),
        runner,
      ),
    );
    startRunner(runner, tools);
  } catch (err) {
    fill(body, failed("The tool list did not load", reason(err), () => void list()));
  }
}

/**
 * Runs a tool as the reader has written it.
 * @param {HTMLElement} el
 * @param {Tool[]} tools
 */
function startRunner(el, tools) {
  let { name } = tools[0];
  let args = example(tools[0], tools);
  let running = false;
  /** @type {{ status:string, text:string } | null} */
  let printed = null;

  async function run(request) {
    running = true;
    printed = null;
    draw();
    const started = performance.now();
    try {
      const res = await post(request);
      const answer = await res.text();
      const status = `HTTP ${res.status} in ${Math.round(performance.now() - started)} ms`;
      try {
        printed = { status, text: pretty(JSON.parse(answer)) };
      } catch {
        // Not JSON. Print it as it came.
        printed = { status, text: answer };
      }
    } catch (err) {
      printed = { status: "No answer", text: reason(err) };
    }
    running = false;
    draw();
  }

  function draw() {
    let parsed;
    let problem = "";
    try {
      parsed = JSON.parse(args);
    } catch (err) {
      problem = reason(err);
    }
    const request = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: parsed } };
    fill(
      el,
      h(
        "div",
        { class: "runner", key: "runner" },
        select({
          id: "tool",
          label: "Tool",
          value: name,
          options: tools.map((t) => ({ value: t.name, text: t.name })),
          onChange(next) {
            name = next;
            args = example(
              tools.find((t) => t.name === next),
              tools,
            );
            printed = null;
            draw();
          },
        }),
        h(
          "div",
          { class: "field" },
          h("label", { for: "arguments" }, "Arguments, as JSON"),
          h("textarea", {
            id: "arguments",
            rows: 7,
            spellcheck: "false",
            value: args,
            "aria-invalid": problem ? "true" : null,
            "aria-describedby": problem ? "arguments-note" : null,
            oninput(e) {
              args = e.currentTarget.value;
              draw();
            },
          }),
          problem && h("span", { id: "arguments-note", class: "note wrong" }, `This is not valid JSON. ${problem}`),
        ),
        h("div", { class: "line" }, button(running ? "Running" : "Run", { primary: true, disabled: running || problem !== "", onclick: () => void run(request) })),
      ),
      h(
        "div",
        { "aria-live": "polite", key: "response" },
        running && loading("the response", 3),
        printed && panel(`Response, ${printed.status}`, h("div", { class: "code" }, code(printed.text), copyButton(printed.text, "the response"))),
      ),
      !problem && [h("p", { key: "same" }, "The same call from a terminal:"), curl(ENDPOINT, request)],
    );
  }
  draw();
}

void list();
