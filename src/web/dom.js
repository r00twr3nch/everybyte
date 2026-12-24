/** The only UI helper in the project: make an element. */
export function h(tag, props = {}, ...children) {
  const svg = /^(svg|path|g|rect|line|circle|text|defs|marker)$/.test(tag);
  const el = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, String(x));
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k === 'class' ? 'class' : k, v === true ? '' : String(v));
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
export const $ = (selector, root = document) => root.querySelector(selector);
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
