import { h } from "./dom.js";

/** How much of an element has to show before it is revealed. */
const SHOWN = 0.15;

/** Eases everything marked `rv` in, once, when it scrolls into view. Siblings follow one another. */
export function reveal() {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        // Something much taller than the screen can never show 15% of itself.
        const fillsHalf = e.rootBounds !== null && e.intersectionRect.height >= e.rootBounds.height / 2;
        if (e.intersectionRatio < SHOWN && !fillsHalf) continue;
        e.target.classList.add("in");
        observer.unobserve(e.target);
      }
    },
    { threshold: Array.from({ length: 16 }, (_, i) => i / 100) },
  );
  for (const el of document.querySelectorAll(".rv")) observer.observe(el);
}

/**
 * A number in a cell of fixed width. When fill() meets it again with another
 * text, the two cross-fade in place and the cell flashes.
 * @param {object} number
 * @param {bigint | null} number.value The exact value, only used to tell which way it moved. null when there is none.
 * @param {string} number.text What is shown.
 * @param {"up" | "down"} [number.better] Which direction is good news. Nothing flashes without it.
 * @param {6 | 8 | 10 | 12 | 16} [number.width] In characters. Each has a class in kizui.css. Choose the longest text the cell will ever hold.
 * @returns {HTMLElement}
 */
export function num({ value, text, better, width = 10 }) {
  const el = h("span", { class: `num num-${width}` }, h("span", null, text));
  el.number = { value, text };
  el.change = (next) => {
    const [was, now] = [el.number, next.number];
    if (was.text === now.text && was.value === now.value) return;
    el.number = now;
    const moved = better && was.value !== null && now.value !== null && was.value !== now.value;
    el.className = `num num-${width}`;
    void el.offsetWidth; // So that the flash starts again when a second change lands during the first.
    if (moved) el.classList.add(now.value > was.value === (better === "up") ? "good" : "bad");
    el.replaceChildren(h("span", { class: "new" }, now.text), ...(was.text === now.text ? [] : [h("span", { class: "old", "aria-hidden": "true" }, was.text)]));
  };
  return el;
}
