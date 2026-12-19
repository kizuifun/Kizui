import { firstAnswer, SPREADS_PATH } from "./api.js";
import { isCalm } from "./frame.js";

const AT_LEAST_MS = 1_150;
const AT_MOST_MS = 9_000;
const FILL_MS = 260;
const FADE_MS = 600;
const CALM_FADE_MS = 140;

const FACES = ['400 1em "Inter"', '500 1em "Inter"', '600 1em "Inter"', '400 1em "IBM Plex Mono"', '500 1em "IBM Plex Mono"'];

const after = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * The splash covers the page until its fonts and first figures are in. The bar
 * is the share of those that have really arrived. The page itself takes the
 * splash away for somebody who comes from another page of this site, and where
 * no script runs, CSS hides it.
 * @param {HTMLElement} splash
 * @param {HTMLElement} opening Its headline waits for the splash to go.
 */
export async function liftSplash(splash, opening) {
  const bar = splash.querySelector(".progress span");
  const fill = (share) => {
    bar.style.transform = `scaleX(${share})`;
  };
  const assets = [...FACES.map((face) => document.fonts.load(face)), firstAnswer(SPREADS_PATH)];
  let landed = 0;
  const land = () => fill(++landed / assets.length);
  const all = assets.map((asset) => asset.then(land, land));

  await Promise.race([Promise.all([...all, after(AT_LEAST_MS)]), after(AT_MOST_MS)]);
  fill(1);
  await after(FILL_MS);
  splash.classList.add("leaving");
  opening.classList.remove("hold");
  await after(isCalm() ? CALM_FADE_MS : FADE_MS);
  splash.remove();
}
