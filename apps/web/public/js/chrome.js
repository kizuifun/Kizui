import { followChain } from "./api.js";
import { wireCopies } from "./copy.js";
import { fill, h } from "./dom.js";
import { count } from "./format.js";
import { sleep, wake, withCalm } from "./frame.js";
import { startLattice } from "./lattice.js";
import { reveal } from "./motion.js";
import { startWallet } from "./wallet-box.js";

/* What every page has: the bar, the menu, the newest block, the wallet, the background and the ring around the pointer. */

const DISMISSED = "kizui:bar-dismissed";
const SLIDES_PAST = 40;

/** The bar slides away when the page is scrolled, and stays away once it is dismissed. */
function startBar() {
  const chrome = document.querySelector(".chrome");
  const bar = chrome.querySelector(".bar");
  // The header's own script has read it from the storage already.
  let dismissed = chrome.classList.contains("up");
  const draw = () => {
    const up = dismissed || scrollY > SLIDES_PAST;
    chrome.classList.toggle("up", up);
    bar.inert = up;
  };
  bar.querySelector("button").onclick = () => {
    dismissed = true;
    try {
      sessionStorage.setItem(DISMISSED, "1");
    } catch {
      // Storage is blocked. The bar stays away until the next page load.
    }
    draw();
  };
  addEventListener("scroll", draw, { passive: true });
  draw();
}

/** Marks the page in the menus, and closes the small one with Escape. */
function startMenu() {
  for (const link of document.querySelectorAll(".header nav a")) {
    const { pathname } = link;
    if (location.pathname === pathname || location.pathname.startsWith(`${pathname}/`)) link.setAttribute("aria-current", "page");
  }
  const menu = document.querySelector(".menu");
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") menu.open = false;
  });
}

/** The newest block, so that no page shows a figure without one. */
function startBlock() {
  const block = document.querySelector(".header .block");
  const line = document.querySelector("#as-of-block");
  followChain(({ data, error }) => {
    block.className = data !== null && error === null ? "block live" : error ? "block down" : "block";
    block.title = error?.message ?? "";
    fill(block, h("span", { class: "sr-only" }, "Block "), data ? count(data.blockNumber) : error ? "No block" : "…");
    if (data) line.textContent = `As of block ${count(data.blockNumber)} on Robinhood Chain.`;
  });
}

const WIDENS = "a, button:not(:disabled), [role='button'], .card";

/**
 * A ring that follows the pointer and widens over anything that can be
 * clicked. The system pointer stays: it is what people aim with, and it still
 * turns into a text cursor over a field.
 */
function startCursor() {
  if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  const ring = document.querySelector(".cursor");
  const at = { x: 0, y: 0 };
  const to = { x: 0, y: 0 };
  let calm = true;

  const step = (dt) => {
    const ease = calm ? 1 : 1 - Math.exp(-dt / 45);
    at.x += (to.x - at.x) * ease;
    at.y += (to.y - at.y) * ease;
    const there = Math.hypot(to.x - at.x, to.y - at.y) < 0.1;
    if (there) Object.assign(at, to);
    ring.style.transform = `translate(${at.x}px, ${at.y}px)`;
    return !there;
  };
  withCalm((now) => {
    calm = now;
    sleep(step);
  });
  addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType === "touch") return;
      Object.assign(to, { x: e.clientX, y: e.clientY });
      // It appears where the pointer is instead of flying in from the corner.
      if (!ring.classList.contains("on")) Object.assign(at, to);
      ring.classList.add("on");
      ring.classList.toggle("wide", e.target instanceof Element && e.target.closest(WIDENS) !== null);
      wake(step);
    },
    { passive: true },
  );
  document.documentElement.addEventListener("pointerleave", () => ring.classList.remove("on"));
}

startBar();
startMenu();
startLattice();
startCursor();
reveal();
wireCopies();
startBlock();
startWallet();
