import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, transform } from "esbuild";
import { CONTRACTS, explorerAddress, TOKEN_ADDRESS } from "../apps/web/public/js/site.js";

/*
 * Puts apps/web/dist together: the pages with their partials written in, the
 * files of public, the SDK, and the two packages from npm that a browser
 * needs. Our own scripts and styles are only made smaller. Nothing is bundled
 * or rewritten for older browsers. Wrangler runs this before dev and deploy.
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const web = join(root, "apps/web");
const dist = join(web, "dist");

/**
 * What the browser takes from npm: the names that public/js and the SDK import, from a package that has them installed.
 * @type {Record<string, { from:string, code:string }>}
 */
const VENDOR = {
  viem: {
    from: join(root, "packages/sdk"),
    code: `
      export { BaseError, ContractFunctionRevertedError, createPublicClient, createWalletClient, custom, decodeFunctionData, defineChain,
        getAddress, parseEventLogs, verifyMessage, WaitForTransactionReceiptTimeoutError } from "viem";
      export { createSiweMessage, generateSiweNonce } from "viem/siwe";`,
  },
  privy: {
    from: web,
    code: `export { default, getUserEmbeddedEthereumWallet, LocalStorage } from "@privy-io/js-sdk-core";`,
  },
};

/** The addresses the site depends on, as a list for the security page. They are written down in packages/sdk/src/chain.js only. */
const contracts = CONTRACTS.map(
  ({ name, address, role }) => `<div>
  <dt>${name}</dt>
  <dd>
    <span class="address">
      <a href="${explorerAddress(address)}">${address}</a>
      <button type="button" class="copy" aria-live="polite" aria-label="Copy the ${name} address" data-copy="${address}">Copy</button>
    </span>
    <span class="dim">${role}</span>
  </dd>
</div>`,
).join("\n");

/** The site's own token, shown under the header on every page so it can't be mistaken for another one. */
const tokenAddress = `<span class="ca">
  <span class="ca-label">CA</span>
  <a href="${explorerAddress(TOKEN_ADDRESS)}"><code>${TOKEN_ADDRESS}</code></a>
  <button type="button" class="copy icon" aria-live="polite" aria-label="Copy the KIZUI contract address" data-copy="${TOKEN_ADDRESS}">
    <svg class="i-copy" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path fill="currentColor" d="M9 2a2 2 0 0 0-2 2v2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2h2a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H9Zm10 2v12h-2V8a2 2 0 0 0-2-2H9V4h10ZM5 8h10v12H5V8Z" /></svg>
    <svg class="i-check" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path fill="currentColor" d="M9 16.2 4.8 12l-1.4 1.4L9 19 20.6 7.4 19.2 6Z" /></svg>
  </button>
</span>`;

/**
 * Writes the partials into a page, as deep as they go, at the place and depth they are named.
 * @param {string} text
 * @param {Map<string, string>} partials
 * @returns {string}
 */
function fillIn(text, partials) {
  return text.replace(/^([ \t]*)(.*?)<!-- (?:include ([\w-]+\.html)|(contracts)|(token-address)) -->/gm, (_, indent, before, name, isContracts, isToken) => {
    const part = name !== undefined ? partials.get(name) : isContracts !== undefined ? contracts : tokenAddress;
    if (part === undefined) throw new Error(`there is no partial ${name}`);
    return `${indent}${before}${fillIn(part.trimEnd(), partials).replaceAll("\n", `\n${indent}`)}`;
  });
}

/**
 * Marks the page in its own menus.
 * @param {string} html
 * @param {string} path
 */
const markMenu = (html, path) => html.replace(/<header[\s\S]*?<\/header>/, (header) => header.replaceAll(`<a href="${path}">`, `<a aria-current="page" href="${path}">`));

/**
 * A page can say something of its own in the bar at the top: <body data-bar="...">.
 * @param {string} html
 */
function writeBar(html) {
  const own = /<body[^>]* data-bar="([^"]+)"/.exec(html)?.[1];
  return own ? html.replace(/(<div class="bar">\s*<p>)[^<]*/, (_, before) => before + own) : html;
}

/**
 * Every script a page needs at once, so that the browser can fetch them all together instead of one after another.
 * @param {string} html
 * @returns {Promise<string[]>} Addresses, as the page names them.
 */
async function scriptsOf(html) {
  const found = new Set();
  const follow = async (path) => {
    if (found.has(path)) return;
    found.add(path);
    const file = path.startsWith("/js/sdk/") ? join(root, "packages/sdk/src", path.slice("/js/sdk/".length)) : join(web, "public", path);
    for (const [, name] of (await readFile(file, "utf8")).matchAll(/^(?:import|\}) .*?from "(.+?)";$|^import "(.+?)";$/gm)) {
      if (name.startsWith("./")) await follow(join(dirname(path), name).replaceAll("\\", "/"));
      else if (name.startsWith("@kizui/sdk/")) await follow(name.replace("@kizui/sdk/", "/js/sdk/"));
      else throw new Error(`${path} imports ${name} for every visitor. Load it when it is needed`);
    }
  };
  for (const [, path] of html.matchAll(/<script type="module" src="(.+?)">/g)) await follow(path);
  return [...found];
}

async function writePages() {
  const partials = new Map();
  for (const name of await readdir(join(web, "partials"))) partials.set(name, await readFile(join(web, "partials", name), "utf8"));
  const names = await readdir(join(web, "pages"));
  for (const name of names) {
    const page = fillIn(await readFile(join(web, "pages", name), "utf8"), partials);
    if (page.includes("<!-- include")) throw new Error(`${name} still names a partial`);
    const ahead = (await scriptsOf(page)).map((path) => `  <link rel="modulepreload" href="${path}">\n`).join("");
    await writeFile(join(dist, name), markMenu(writeBar(page).replace("</head>", `${ahead}</head>`), `/${name.replace(".html", "")}`));
  }
  return names.length;
}

/**
 * Copies a folder of scripts or styles, smaller.
 * @param {string} from
 * @param {string} to
 * @param {"js" | "css"} loader
 */
async function shrink(from, to, loader) {
  const names = (await readdir(from, { withFileTypes: true })).filter((f) => f.isFile() && f.name.endsWith(`.${loader}`)).map((f) => f.name);
  await mkdir(to, { recursive: true });
  await Promise.all(
    names.map(async (name) => {
      const { code } = await transform(await readFile(join(from, name), "utf8"), { loader, minify: true, target: "esnext", legalComments: "none" });
      await writeFile(join(to, name), code);
    }),
  );
}

/** Packs both together, so that what they share is in one file that is fetched once. */
const packVendor = () =>
  build({
    entryPoints: Object.keys(VENDOR).map((name) => ({ in: `vendor:${name}`, out: name })),
    outdir: join(dist, "js/vendor"),
    plugins: [
      {
        name: "vendor",
        setup({ onResolve, onLoad }) {
          onResolve({ filter: /^vendor:/ }, ({ path }) => ({ path: path.slice("vendor:".length), namespace: "vendor" }));
          onLoad({ filter: /.*/, namespace: "vendor" }, ({ path }) => ({ contents: VENDOR[path].code, resolveDir: VENDOR[path].from }));
        },
      },
    ],
    bundle: true,
    splitting: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "esnext",
    legalComments: "linked",
  });

await rm(dist, { recursive: true, force: true });
await mkdir(dirname(join(dist, "js/vendor")), { recursive: true });
await cp(join(web, "public"), dist, { recursive: true });
const [pages] = await Promise.all([
  writePages(),
  shrink(join(web, "public/js"), join(dist, "js"), "js"),
  shrink(join(web, "public/css"), join(dist, "css"), "css"),
  shrink(join(root, "packages/sdk/src"), join(dist, "js/sdk"), "js"),
  packVendor(),
]);
console.log(`dist: ${pages} pages`);
