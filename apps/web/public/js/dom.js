/*
 * The few lines every page builds its live parts with. h() makes an element.
 * fill() puts elements into a place on the page and reuses what already stands
 * there, so that a refresh does not take the focus, the scroll position or an
 * open list away from the reader.
 */

const SVG = "http://www.w3.org/2000/svg";
const SVG_TAGS = new Set(["svg", "path"]);

/** @typedef {Node | string | number | boolean | null | undefined | Child[]} Child */

/**
 * Makes an element. A prop that is null, undefined or false is left out, and a
 * function becomes a handler: `onclick`. `key` names an element among its
 * siblings. `value` and `checked` are kept on the field at every fill().
 * @param {string} tag
 * @param {Record<string, unknown> | null} [props]
 * @param {...Child} children
 * @returns {HTMLElement}
 */
export function h(tag, props, ...children) {
  const el = SVG_TAGS.has(tag) ? document.createElementNS(SVG, tag) : document.createElement(tag);
  const { key, value, checked, ...rest } = props ?? {};
  if (key !== undefined) el.key = key;
  for (const [name, given] of Object.entries(rest)) {
    if (given === null || given === undefined || given === false) continue;
    if (typeof given === "function") {
      el[name] = given;
      (el.handlers ??= []).push(name);
    } else el.setAttribute(name, given === true ? "" : given);
  }
  el.append(...nodesOf(children));
  if (value !== undefined) el.value = el.wanted = value;
  if (checked !== undefined) el.checked = el.ticked = checked;
  return el;
}

/**
 * Stands in for an element that is on the page already and looks after itself,
 * such as a chart. Drawing around it then does not touch it.
 * @param {HTMLElement} el
 * @returns {HTMLElement}
 */
export function stay(el) {
  const stand = document.createElement("i");
  stand.setAttribute("data-stands", "");
  stand.standsFor = el;
  return stand;
}

/**
 * @param {Child[]} children
 * @returns {Node[]}
 */
const nodesOf = (children) =>
  children
    .flat(Infinity)
    .filter((c) => c !== null && c !== undefined && c !== false && c !== true && c !== "")
    .map((c) => (c instanceof Node ? c : document.createTextNode(String(c))));

/**
 * Makes `children` the whole content of `parent`.
 * @param {Element} parent
 * @param {...Child} children
 */
export function fill(parent, ...children) {
  const given = nodesOf(children);
  const staying = new Set(given.map((n) => n.standsFor));
  const before = [...parent.childNodes];
  const named = new Map(before.filter((n) => n.key !== undefined).map((n) => [n.key, n]));
  const others = before.filter((n) => n.key === undefined && !staying.has(n));
  const after = given.map((node) => {
    if (node.standsFor) return node.standsFor;
    const old = node.key === undefined ? others.shift() : named.get(node.key);
    if (old && alike(old, node)) {
      patch(old, node);
      return old;
    }
    for (const stand of node.querySelectorAll?.("[data-stands]") ?? []) stand.replaceWith(stand.standsFor);
    return node;
  });

  const kept = new Set(after);
  for (const node of before) if (!kept.has(node)) node.remove();
  let next = parent.firstChild;
  for (const node of after) {
    if (node === next) next = next.nextSibling;
    else parent.insertBefore(node, next);
  }
}

/** Something that looks after itself (`own`) is only ever like itself. */
const alike = (a, b) => a.nodeName === b.nodeName && !a.own && !b.own;

/**
 * Makes `old` the same as `node`, which is then thrown away.
 * @param {Node} old
 * @param {Node} node
 */
function patch(old, node) {
  if (old.nodeType !== Node.ELEMENT_NODE) {
    if (old.data !== node.data) old.data = node.data;
    return;
  }
  if (old.change && node.change) return old.change(node);
  for (const { name } of [...old.attributes]) {
    // The reader opens and closes these.
    if (!node.hasAttribute(name) && name !== "open") old.removeAttribute(name);
  }
  for (const { name, value } of node.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  for (const name of old.handlers ?? []) old[name] = null;
  for (const name of node.handlers ?? []) old[name] = node[name];
  old.handlers = node.handlers;
  if (old.nodeName !== "TEXTAREA") fill(old, ...node.childNodes);
  if (node.wanted !== undefined && old.value !== node.wanted) old.value = node.wanted;
  if (node.ticked !== undefined) old.checked = node.ticked;
}
