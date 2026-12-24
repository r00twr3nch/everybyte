/** @typedef {import('./html.js').Node} Node */
/** @typedef {{ parts: { tag?: string, id?: string, classes: string[], attrs: string[], never: boolean, child: boolean }[], weight: number }} Selector */

/** What a page looks like before anyone styles it. */
const DEFAULTS = `
html,body,div,p,h1,h2,h3,h4,h5,h6,ul,ol,li,dl,dt,dd,form,header,footer,main,nav,section,article,aside,blockquote,pre,hr,table,tbody,thead,tfoot,tr,fieldset,figure,figcaption,center,address,details,summary{display:block}
head,script,style,template,noscript,title,meta,link,svg,iframe,select,datalist,dialog{display:none}
body{margin:8px} p,ul,ol,dl,blockquote,pre,figure{margin:1em 0} ul,ol{padding-left:40px} dd{margin-left:40px} blockquote,figure{margin-left:40px;margin-right:40px}
h1{font-size:2em;margin:.67em 0;font-weight:bold} h2{font-size:1.5em;margin:.83em 0;font-weight:bold} h3{font-size:1.17em;margin:1em 0;font-weight:bold}
h4{margin:1.33em 0;font-weight:bold} h5{font-size:.83em;margin:1.67em 0;font-weight:bold} h6{font-size:.67em;margin:2.33em 0;font-weight:bold}
b,strong,th{font-weight:bold} i,em,cite,address{font-style:italic} small{font-size:.83em} code,pre,tt,kbd,samp{font-family:monospace} pre{white-space:pre}
a:link{color:#0000ee;text-decoration:underline} center{text-align:center} hr{margin:8px 0;border-top:1px solid #808080} td,th{padding:1px} table{text-align:left}`;

const INHERITED = ['color', 'font-size', 'font-weight', 'font-style', 'font-family', 'line-height', 'text-align', 'white-space', 'visibility', 'text-transform'];

/** @param {string} raw @returns {Selector | null} */
function parseSelector(raw) {
  const tokens = raw.trim().replace(/\s*>\s*/g, ' >').split(/\s+(?![^[]*\])/);
  const parts = [];
  let [ids, classes, tags] = [0, 0, 0];
  for (let token of tokens) {
    if (!token) continue;
    const child = token[0] === '>';
    if (child) token = token.slice(1);
    const part = { tag: undefined, id: undefined, classes: [], attrs: [], never: false, child };
    const re = /([#.]?)([\w-]+|\*)|\[([^\]]+)\]|(::?)([\w-]+)(\([^)]*\))?/gy;
    let m, last = 0;
    while ((m = re.exec(token))) {
      last = re.lastIndex;
      if (m[3]) { part.attrs.push(m[3]); classes++; }
      else if (m[4]) { if (m[4] === ':' && m[5] === 'link') part.attrs.push('href'); else if (m[5] === 'root') part.tag = 'html'; else part.never = true; classes++; }
      else if (m[1] === '#') { part.id = m[2]; ids++; }
      else if (m[1] === '.') { part.classes.push(m[2]); classes++; }
      else if (m[2] !== '*') { part.tag = m[2].toLowerCase(); tags++; }
    }
    if (last !== token.length) return null;
    parts.push(part);
  }
  return parts.length ? { parts, weight: ids * 1e6 + classes * 1e3 + tags } : null;
}

/** @param {string} body */
export function parseDeclarations(body) {
  /** @type {[string, string, boolean][]} */
  const out = [];
  for (const piece of body.split(/;(?![^(]*\))/)) {
    const colon = piece.indexOf(':');
    if (colon < 0) continue;
    const name = piece.slice(0, colon).trim().toLowerCase();
    let value = piece.slice(colon + 1).trim();
    const important = /!\s*important$/i.test(value);
    value = value.replace(/\s*!\s*important$/i, '');
    if (name && value) out.push([name, value, important]);
  }
  return out;
}

const mediaMatches = (/** @type {string} */ query, { width }) => query.split(',').some((q) => {
  if (/print|prefers-color-scheme:\s*dark|prefers-reduced|hover|orientation/.test(q)) return false;
  for (const [, kind, n, unit] of q.matchAll(/(min|max)-width:\s*([\d.]+)(px|em|rem)/g)) {
    const px = Number(n) * (unit === 'px' ? 1 : 16);
    if (kind === 'min' ? width < px : width > px) return false;
  }
  return true;
});

/** @param {string} css @returns {{ selector: Selector, declarations: [string, string, boolean][] }[]} */
export function parseCss(css, viewport = { width: 1024, height: 640 }) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--|-->/g, '');
  const rules = [];
  let at = 0;
  const closeOf = (open) => { let depth = 1, i = open + 1; for (; i < src.length && depth; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; } return i; };
  while (at < src.length) {
    const open = src.indexOf('{', at);
    if (open < 0) break;
    const semi = src.indexOf(';', at);
    if (src.slice(at).trimStart()[0] === '@' && semi >= 0 && semi < open) { at = semi + 1; continue; }
    const prelude = src.slice(at, open).trim();
    const end = closeOf(open);
    const body = src.slice(open + 1, end - 1);
    if (prelude[0] === '@') { if (/^@media/i.test(prelude) && mediaMatches(prelude.slice(6), viewport)) rules.push(...parseCss(body, viewport)); }
    else for (const s of prelude.split(',')) { const selector = parseSelector(s); if (selector) rules.push({ selector, declarations: parseDeclarations(body) }); }
    at = end;
  }
  return rules;
}

function matchesPart(/** @type {Node} */ node, part) {
  if (part.never || (part.tag && part.tag !== node.tag)) return false;
  if (part.id && node.attrs?.id !== part.id) return false;
  if (part.classes.length) { const own = (node.attrs?.class ?? '').split(/\s+/); if (!part.classes.every((c) => own.includes(c))) return false; }
  return part.attrs.every((a) => { const [, name, value] = /^\s*([\w-]+)(?:[~|^$*]?=\s*["']?([^"']*)["']?)?\s*$/.exec(a) ?? []; return name && node.attrs?.[name] !== undefined && (value === undefined || node.attrs[name].includes(value)); });
}

/** @param {Node} node @param {Selector} selector */
export function matches(node, selector, i = selector.parts.length - 1) {
  if (node.tag === '#document' || !matchesPart(node, selector.parts[i])) return false;
  if (i === 0) return true;
  for (let up = node.parent; up; up = up.parent) {
    if (matches(up, selector, i - 1)) return true;
    if (selector.parts[i].child) return false;
  }
  return false;
}

function expand(name, value) {
  if (name === 'margin' || name === 'padding') {
    const v = value.split(/\s+/);
    const [t, r = t, b = t, l = r] = v;
    return [[`${name}-top`, t], [`${name}-right`, r], [`${name}-bottom`, b], [`${name}-left`, l]];
  }
  if (name === 'background') { const color = value.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|\b(?:white|black|red|green|blue|gr[ae]y|silver|yellow|orange|navy|teal|purple|maroon|transparent|none)\b/i)?.[0]; return color ? [['background-color', color === 'none' ? 'transparent' : color]] : []; }
  if (name === 'font') { const m = /(\bbold\b|\b[1-9]00\b)?.*?([\d.]+(?:px|em|rem|pt|%))(?:\/([\d.]+\w*))?\s+(.+)/i.exec(value); return m ? [m[1] && ['font-weight', m[1]], ['font-size', m[2]], m[3] && ['line-height', m[3]], ['font-family', m[4]]].filter(Boolean) : []; }
  return [[name, value]];
}

const defaults = parseCss(DEFAULTS);

/**
 * Decide the final style of every element: defaults, then the page's own rules by
 * specificity, then style="", then whatever was marked !important.
 * @param {Node} root @param {string[]} sheets
 * @returns {Map<Node, Record<string, string>>}
 */
export function cascade(root, sheets, viewport = { width: 1024, height: 640 }) {
  const rules = [...defaults.map((r) => ({ ...r, origin: 0 })), ...sheets.flatMap((s) => parseCss(s, viewport)).map((r) => ({ ...r, origin: 1 }))];
  /** @type {Map<Node, Record<string, string>>} */
  const styles = new Map();
  const visit = (/** @type {Node} */ node, /** @type {Record<string, string>} */ inherited) => {
    /** @type {Record<string, string>} */
    const style = {};
    for (const p of INHERITED) if (inherited[p] !== undefined) style[p] = inherited[p];
    if (node.kind === 'element') {
      const hits = rules.map((r, order) => ({ ...r, order })).filter((r) => matches(node, r.selector)).sort((a, b) => a.origin - b.origin || a.selector.weight - b.selector.weight || a.order - b.order);
      const declared = [...presentational(node), ...hits.flatMap((h) => h.declarations), ...parseDeclarations(node.attrs?.style ?? '')];
      for (const pass of [false, true]) for (const [name, value, important] of declared) if (!!important === pass) for (const [n, v] of expand(name, value)) if (v !== 'inherit') style[n] = v; else style[n] = inherited[n];
      const parent = parseFloat(inherited['font-size'] ?? '16');
      style['font-size'] = `${length(style['font-size'] ?? '1em', { em: parent, percent: parent, ...viewport }) ?? parent}px`;
    }
    styles.set(node, style);
    for (const c of node.children) visit(c, style);
  };
  visit(root, { 'font-size': '16px', color: '#000000' });
  return styles;
}

/** The old ways: bgcolor, align, width. Still alive on Hacker News. @returns {[string, string, boolean][]} */
function presentational(/** @type {Node} */ node) {
  const a = node.attrs ?? {};
  /** @type {[string, string, boolean][]} */
  const out = [];
  if (a.bgcolor) out.push(['background-color', a.bgcolor, false]);
  if (a.align && /left|right|center/i.test(a.align)) out.push(['text-align', a.align.toLowerCase(), false]);
  if (a.width && /^(table|td|th|img)$/.test(node.tag)) out.push(['width', /%$/.test(a.width) ? a.width : `${parseFloat(a.width)}px`, false]);
  if (a.hidden !== undefined) out.push(['display', 'none', false]);
  return out;
}

const KEYWORDS = { small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'x-small': 10, 'xx-small': 9, thin: 1, thick: 5 };

/** Turn a CSS length into pixels, or null for auto and friends. */
export function length(/** @type {string | undefined} */ value, { em = 16, percent = 0, width = 1024, height = 640 } = {}) {
  if (value === undefined) return null;
  if (value in KEYWORDS) return KEYWORDS[value];
  const m = /^(-?[\d.]+)(px|em|rem|pt|vw|vh|%|ch|ex)?$/.exec(value.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return n * ({ px: 1, em, rem: 16, pt: 4 / 3, vw: width / 100, vh: height / 100, '%': percent / 100, ch: em / 2, ex: em / 2 }[m[2]] ?? (n === 0 ? 0 : 1));
}
