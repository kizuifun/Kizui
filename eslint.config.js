/* Only what breaks or misleads. How the code is laid out is left to whoever writes it. */

/** @param {string} names */
const globals = (names) => Object.fromEntries(names.split(" ").map((name) => [name, "readonly"]));

const EVERYWHERE =
  "AbortController AbortSignal atob btoa clearInterval clearTimeout console crypto DOMException Event EventTarget fetch Headers performance queueMicrotask Request Response setInterval setTimeout structuredClone TextDecoder TextEncoder URL URLSearchParams";
const BROWSER =
  "addEventListener cancelAnimationFrame CustomEvent devicePixelRatio dispatchEvent document Element getComputedStyle history HTMLElement innerHeight innerWidth IntersectionObserver localStorage location matchMedia MutationObserver navigator Node Path2D removeEventListener requestAnimationFrame ResizeObserver scrollX scrollY sessionStorage WebSocket window";

export default [
  { ignores: ["**/dist/**", "**/.wrangler/**", "contracts/**", "promo/**"] },
  {
    files: ["**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals(EVERYWHERE) },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "constructor-super": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-cond-assign": "error",
      "no-const-assign": "error",
      "no-constant-condition": ["error", { checkLoops: false }],
      "no-dupe-args": "error",
      "no-dupe-class-members": "error",
      "no-dupe-else-if": "error",
      "no-dupe-keys": "error",
      "no-duplicate-case": "error",
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-fallthrough": "error",
      "no-func-assign": "error",
      "no-import-assign": "error",
      "no-loss-of-precision": "error",
      "no-redeclare": "error",
      "no-self-assign": "error",
      "no-shadow-restricted-names": "error",
      "no-sparse-arrays": "error",
      "no-this-before-super": "error",
      "no-undef": "error",
      "no-unreachable": "error",
      "no-unsafe-finally": "error",
      "no-unsafe-negation": "error",
      "no-unsafe-optional-chaining": "error",
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none", ignoreRestSiblings: true }],
      "no-var": "error",
      "prefer-const": "error",
      "use-isnan": "error",
      "valid-typeof": "error",
    },
  },
  { files: ["apps/web/public/js/**"], languageOptions: { globals: globals(BROWSER) } },
  { files: ["apps/*/src/**"], languageOptions: { globals: globals("HTMLRewriter") } },
  { files: ["scripts/**", "**/test/**"], languageOptions: { globals: globals("Buffer process") } },
];
