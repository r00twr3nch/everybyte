/**
 * A small HTML parser: characters to tokens to a tree. It handles what real
 * pages throw at it (unclosed tags, raw text, implied elements) without trying
 * to be the 1,500 page spec.
 *
 * @typedef {{ kind: 'text' | 'element' | 'comment' | 'doctype', tag?: string, attrs?: Record<string, string>, text?: string, children: Node[], parent: Node | null, start: number, end: number }} Node
 * @typedef {{ kind: 'open' | 'close' | 'text' | 'comment' | 'doctype', tag?: string, attrs?: Record<string, string>, text?: string, start: number, end: number }} Token
 */
const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '));
const RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript']);
const HEAD = new Set('title meta link style script base noscript template'.split(' '));
/** Opening one of these closes a paragraph that was left open. */
const ENDS_P = new Set('address article aside blockquote details div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul'.split(' '));
/** Opening the key closes any of the values still open. */
const CLOSES = { li: ['li'], dt: ['dt', 'dd'], dd: ['dt', 'dd'], tr: ['tr', 'td', 'th'], td: ['td', 'th'], th: ['td', 'th'], option: ['option'], tbody: ['thead', 'tr', 'td', 'th'], body: ['head'] };
const SCOPE = { li: ['ul', 'ol'], dt: ['dl'], dd: ['dl'], tr: ['table'], td: ['tr', 'table'], th: ['tr', 'table'], option: ['select'], tbody: ['table'] };
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', middot: '·', bull: '•', mdash: '\u2014', ndash: '\u2013', hellip: '…', laquo: '«', raquo: '»', rarr: '→', larr: '←', times: '×' };

export const unescape = (/** @type {string} */ s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));?/gi, (all, h, d, n) => {
  if (n) return NAMED[n.toLowerCase()] ?? all;
  const code = h ? parseInt(h, 16) : Number(d);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
});

/** @param {string} src @returns {Token[]} */
export function tokenize(src) {
  /** @type {Token[]} */
  const out = [];
  const say = (start, end) => { if (end > start) out.push({ kind: 'text', text: unescape(src.slice(start, end)), start, end }); };
  let at = 0;
  while (at < src.length) {
    const lt = src.indexOf('<', at);
    if (lt < 0) { say(at, src.length); break; }
    if (!/[a-z!/?]/i.test(src[lt + 1] ?? '')) { say(at, lt + 1); at = lt + 1; continue; }
    say(at, lt);
    if (src.startsWith('<!--', lt)) {
      const close = src.indexOf('-->', lt + 4);
      at = close < 0 ? src.length : close + 3;
      out.push({ kind: 'comment', text: src.slice(lt + 4, close < 0 ? src.length : close), start: lt, end: at });
      continue;
    }
    if (src[lt + 1] === '!' || src[lt + 1] === '?') {
      const close = src.indexOf('>', lt);
      at = close < 0 ? src.length : close + 1;
      out.push({ kind: 'doctype', text: src.slice(lt + 2, at - 1).trim(), start: lt, end: at });
      continue;
    }
    const closing = src[lt + 1] === '/';
    const name = /^[a-z][^\s/>]*/i.exec(src.slice(lt + (closing ? 2 : 1), lt + 80))?.[0];
    if (!name) { const close = src.indexOf('>', lt); at = close < 0 ? src.length : close + 1; continue; }
    const tag = name.toLowerCase();
    let i = lt + (closing ? 2 : 1) + name.length;
    /** @type {Record<string, string>} */
    const attrs = {};
    while (i < src.length && src[i] !== '>') {
      if (/[\s/]/.test(src[i])) { i++; continue; }
      const from = i;
      while (i < src.length && !/[\s=>/]/.test(src[i])) i++;
      const key = src.slice(from, i).toLowerCase();
      if (i === from) { i++; continue; }
      while (/\s/.test(src[i] ?? '')) i++;
      let value = '';
      if (src[i] === '=') {
        i++;
        while (/\s/.test(src[i] ?? '')) i++;
        const quote = src[i];
        if (quote === '"' || quote === "'") { const close = src.indexOf(quote, i + 1); const end = close < 0 ? src.length : close; value = src.slice(i + 1, end); i = end + 1; }
        else { const v = i; while (i < src.length && !/[\s>]/.test(src[i])) i++; value = src.slice(v, i); }
      }
      attrs[key] ??= unescape(value);
    }
    at = Math.min(src.length, i + 1);
    out.push(closing ? { kind: 'close', tag, start: lt, end: at } : { kind: 'open', tag, attrs, start: lt, end: at });
    if (!closing && RAW.has(tag)) {
      const rest = src.slice(at).search(new RegExp(`</${tag}[\\s>]`, 'i'));
      const end = rest < 0 ? src.length : at + rest;
      if (end > at) out.push({ kind: 'text', text: tag === 'title' || tag === 'textarea' ? unescape(src.slice(at, end)) : src.slice(at, end), start: at, end });
      at = end;
    }
  }
  return out;
}

/** @param {string} src */
export function parseHtml(src) {
  const tokens = tokenize(src);
  /** @returns {Node} */
  const make = (kind, t, extra = {}) => ({ kind, children: [], parent: null, start: t.start, end: t.end, ...extra });
  const root = make('element', { start: 0, end: src.length }, { tag: '#document', attrs: {} });
  /** @type {Node[]} */
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const add = (node) => { node.parent = top(); top().children.push(node); return node; };
  const push = (tag, t, attrs = {}) => { const n = add(make('element', t, { tag, attrs })); stack.push(n); return n; };
  const popTo = (i) => { while (stack.length > i) stack.pop(); };
  const lastOf = (tags, stop = []) => { for (let i = stack.length - 1; i > 0; i--) { if (tags.includes(stack[i].tag)) return i; if (stop.includes(stack[i].tag)) return -1; } return -1; };
  const find = (tag) => stack.find((n) => n.tag === tag) ?? root.children.find((n) => n.tag === 'html')?.children.find((n) => n.tag === tag);
  let sawBody = false;
  /** Browsers invent <html>, <head> and <body> when you leave them out. So do we. */
  const ensure = (t, wantsHead) => {
    if (stack.length === 1) { const html = root.children.find((n) => n.tag === 'html'); if (html) stack.push(html); else push('html', { start: t.start, end: t.start }); }
    if (top().tag === 'html') {
      if (wantsHead && !sawBody) { const head = find('head'); if (head) stack.push(head); else push('head', { start: t.start, end: t.start }); }
      else { const body = find('body'); if (body) stack.push(body); else push('body', { start: t.start, end: t.start }); sawBody = true; }
    } else if (top().tag === 'head' && !wantsHead) { stack.pop(); ensure(t, false); }
  };

  for (const t of tokens) {
    if (t.kind === 'doctype' || t.kind === 'comment') { add(make(t.kind, t, { text: t.text })); continue; }
    if (t.kind === 'text') {
      const inRaw = RAW.has(top().tag);
      if (!inRaw && !t.text.trim() && ['#document', 'html', 'head', 'table', 'tbody', 'tr', 'ul', 'ol'].includes(top().tag)) continue;
      if (!inRaw) ensure(t, false);
      add(make('text', t, { text: t.text }));
      continue;
    }
    if (t.kind === 'close') {
      if (t.tag === 'body' || t.tag === 'html') continue;
      const i = lastOf([t.tag]);
      if (i > 0) { stack[i].end = t.end; popTo(i); }
      continue;
    }
    if (t.tag === 'html') { const html = root.children.find((n) => n.tag === 'html'); if (html) Object.assign(html.attrs, t.attrs); else push('html', t, t.attrs); continue; }
    if (t.tag === 'head') { if (stack.length === 1) push('html', t); if (!find('head')) push('head', t, t.attrs); continue; }
    if (t.tag === 'body') {
      if (stack.length === 1) { const html = root.children.find((n) => n.tag === 'html'); if (html) stack.push(html); else push('html', t); }
      if (top().tag !== 'html') popTo(Math.max(2, stack.findIndex((n) => n.tag === 'html') + 1));
      const body = find('body');
      if (body) Object.assign(body.attrs, t.attrs); else push('body', t, t.attrs);
      sawBody = true;
      continue;
    }
    ensure(t, HEAD.has(t.tag));
    if (ENDS_P.has(t.tag)) { const p = lastOf(['p'], ['button', 'td', 'th', 'table']); if (p > 0) popTo(p); }
    if (CLOSES[t.tag]) for (let i; (i = lastOf(CLOSES[t.tag], SCOPE[t.tag])) > 0;) popTo(i);
    if (VOID.has(t.tag)) add(make('element', t, { tag: t.tag, attrs: t.attrs }));
    else push(t.tag, t, t.attrs);
  }
  return { root, tokens };
}

/** @param {Node} node @param {(n: Node, depth: number) => void} visit */
export function walk(node, visit, depth = 0) { visit(node, depth); for (const c of node.children) walk(c, visit, depth + 1); }

/** The other files this page asks for before it is finished. @param {Node} root */
export function resources(root) {
  /** @type {{ kind: string, url: string }[]} */
  const out = [];
  walk(root, (n) => {
    const a = n.attrs ?? {};
    if (n.tag === 'script' && a.src) out.push({ kind: 'script', url: a.src });
    else if (n.tag === 'link' && a.href && /stylesheet/i.test(a.rel ?? '')) out.push({ kind: 'style', url: a.href });
    else if (n.tag === 'link' && a.href && /icon|preload|manifest/i.test(a.rel ?? '')) out.push({ kind: 'link', url: a.href });
    else if (n.tag === 'img' && a.src && !a.src.startsWith('data:')) out.push({ kind: 'image', url: a.src });
  });
  return out.filter((r, i) => out.findIndex((o) => o.url === r.url) === i);
}
