import { h } from "./dom.js";

const SAY = { idle: "Copy", done: "Copied", failed: "Select and copy" };

/**
 * @param {HTMLButtonElement} button
 * @param {string} text
 * @param {string} what
 */
async function copy(button, text, what) {
  // An icon button keeps its icon: the state goes on the element instead of replacing its content.
  const icon = button.classList.contains("icon");
  const say = (state) => {
    if (icon) button.dataset.state = state;
    else button.textContent = SAY[state];
    button.setAttribute("aria-label", `${SAY[state]} ${what}`);
  };
  try {
    await navigator.clipboard.writeText(text);
    say("done");
  } catch {
    say("failed");
  }
  setTimeout(() => say("idle"), 2000);
}

/**
 * A button that copies `text`. `what` says which one to a screen reader: "Copy the USDG address".
 * @param {string} text
 * @param {string} what
 */
export const copyButton = (text, what) =>
  h("button", { type: "button", class: "copy", "aria-live": "polite", "aria-label": `Copy ${what}`, onclick: (e) => void copy(e.currentTarget, text, what) }, "Copy");

/**
 * A command that runs as it stands against the site it is read on. With `body` it posts JSON.
 * @param {string} path
 * @param {object} [body]
 */
export function curl(path, body) {
  const command = body
    ? `curl -sS -X POST '${location.origin}${path}' \\\n  -H 'Content-Type: application/json' \\\n  -d '${JSON.stringify(body)}'`
    : `curl -sS '${location.origin}${path}'`;
  return h("div", { class: "code" }, h("pre", { tabindex: "0" }, h("code", null, command)), copyButton(command, "the command"));
}

/** Makes the copy buttons that stand in the page's own HTML work, and points its commands at this site. */
export function wireCopies() {
  for (const code of document.querySelectorAll("[data-command]")) code.textContent = code.textContent.replace("https://kizui.fun", location.origin);
  for (const button of document.querySelectorAll("button[data-copy]")) {
    const what = button.getAttribute("aria-label").replace("Copy ", "");
    // Without a text of its own it copies the code it stands beside.
    button.onclick = () => void copy(button, button.dataset.copy || button.parentElement.querySelector("code").textContent, what);
  }
}
