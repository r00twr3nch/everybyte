import { cascade, length } from './css.js';
import { walk } from './html.js';

/** @typedef {import('./html.js').Node} Node */
/** @typedef {{ op: 'rect' | 'text', x: number, y: number, w: number, h: number, color: string, text?: string, font?: string, size?: number, underline?: boolean, alpha: number, node: Node }} Paint */
/** @typedef {{ node: Node, x: number, y: number, w: number, h: number, depth: number }} Box */

const font = (s) => `${/italic/.test(s['font-style'] ?? '') ? 'italic ' : ''}${/bold|[6-9]00/.test(s['font-weight'] ?? '') ? 'bold ' : ''}${parseFloat(s['font-size'])}px ${/mono|courier|consol/i.test(s['font-family'] ?? '') ? 'monospace' : /(^|[^-])\bserif|times|georgia/i.test(s['font-family'] ?? 'serif') ? 'serif' : 'sans-serif'}`;

/** Remember the answer for every node, tables inside tables would ask again and again. */
const once = (fn) => { const seen = new Map(); return (node) => { if (!seen.has(node)) seen.set(node, fn(node)); return seen.get(node); }; };

/**
 * Work out where everything goes. Blocks stack, words flow and wrap. There is
 * no flexbox, no grid and no floats, which makes this about as clever as a
 * browser from 1996, and that is enough to see how the idea works.
 *
 * @param {Node} root
 * @param {{ width: number, height: number, measure: (text: string, font: string) => number }} options
 */
export function layout(root, { width, height, measure }) {
  /** @type {string[]} */
  const sheets = [];
  walk(root, (n) => { if (n.tag === 'style') sheets.push(n.children.map((c) => c.text).join('')); });
  const styles = cascade(root, sheets, { width, height });
  /** @type {Paint[]} */ const paints = [];
  /** @type {Box[]} */ const boxes = [];
  const px = (s, name, percent) => length(s[name], { em: parseFloat(s['font-size']), percent, width, height });
  const isBlock = (n) => n.kind === 'element' && /^(block|flex|grid|table|list-item)$/.test(styles.get(n).display ?? 'inline');
  const hidden = (n) => n.kind === 'comment' || n.kind === 'doctype' || styles.get(n).display === 'none' || /absolute|fixed/.test(styles.get(n).position ?? '');
  const hasBlock = (n) => n.children.some((c) => !hidden(c) && (isBlock(c) || (c.kind === 'element' && hasBlock(c))));

  /** Lay out a run of inline content, one line at a time. */
  function inline(nodes, x, y, w, base, alpha, depth) {
    let line = [], cx = 0, space = false;
    const top = y;
    const flush = () => {
      if (!line.length) return;
      const tall = Math.max(...line.map((i) => i.h));
      const used = line.at(-1).x + line.at(-1).w;
      const shift = { center: (w - used) / 2, right: w - used }[base['text-align']] ?? 0;
      for (const i of line) {
        const item = { ...i, x: x + i.x + Math.max(0, shift), y: y + tall - i.h };
        if (i.op !== 'gap') paints.push(item);
      }
      y += tall; line = []; cx = 0; space = false;
    };
    const word = (t, s, node, underline, a) => {
      const f = font(s), size = parseFloat(s['font-size']);
      const lh = length(s['line-height'], { em: size, percent: size }) ?? size * 1.25;
      const h = /^[\d.]+$/.test(s['line-height'] ?? '') ? Number(s['line-height']) * size : lh;
      const gap = space && line.length ? measure(' ', f) : 0;
      const tw = measure(t, f);
      if (cx + gap + tw > w && line.length) flush();
      else cx += gap;
      const before = line.at(-1);
      if (gap && underline && before?.node === node) before.w += gap; // a link's underline runs on under the space
      line.push({ op: 'text', x: cx, w: tw, h, color: s.color, text: t, font: f, size, underline, alpha: a, node });
      cx += tw; space = false;
    };
    const visit = (n, underline, a) => {
      if (hidden(n)) return;
      const s = styles.get(n);
      if (n.kind === 'text') {
        const ps = styles.get(n.parent);
        const t = ps['text-transform'] === 'uppercase' ? n.text.toUpperCase() : n.text;
        if (/pre/.test(ps['white-space'] ?? '')) { t.split('\n').forEach((l, i) => { if (i) { if (!line.length) y += parseFloat(ps['font-size']) * 1.25; flush(); } if (l) word(l.replace(/\t/g, '    '), ps, n, underline, a); }); return; }
        for (const piece of t.split(/([ \t\r\n]+)/)) { if (!piece) continue; if (/^[ \t\r\n]/.test(piece)) space = true; else word(piece, ps, n, underline, a); }
        return;
      }
      if (n.tag === 'br') { if (!line.length) y += parseFloat(s['font-size']) * 1.25; flush(); return; }
      const under = underline || /underline/.test(s['text-decoration'] ?? '') && !/none/.test(s['text-decoration']);
      const alphaHere = a * (Number(s.opacity ?? 1) || 0);
      if (n.tag === 'img' || n.tag === 'input' || n.tag === 'button' || n.tag === 'textarea') {
        if (n.attrs.type === 'hidden') return;
        const iw = Math.min(w, px(s, 'width', w) ?? (parseFloat(n.attrs.width) || (n.tag === 'img' ? 24 : 140))), ih = px(s, 'height', 0) ?? (parseFloat(n.attrs.height) || (n.tag === 'img' ? 24 : 22));
        if (iw < 3 || ih < 3) return;
        const gap = space && line.length ? 5 : 0;
        if (cx + gap + iw > w && line.length) flush(); else cx += gap;
        line.push({ op: 'rect', x: cx, w: iw, h: ih, color: n.tag === 'img' ? '#c9ced2' : '#e9edf0', alpha: alphaHere, node: n });
        cx += iw; space = false;
        return;
      }
      for (const c of n.children) visit(c, under, alphaHere);
    };
    for (const n of nodes) visit(n, false, alpha);
    flush();
    if (y > top) boxes.push({ node: nodes[0].parent, x, y: top, w, h: y - top, depth });
    return y;
  }

  /** @returns {number} the y just below this block, and its bottom margin in `after` */
  function block(node, x, y, w, alpha, depth, after = { margin: 0 }, cell = false) {
    const s = styles.get(node);
    const [mt, mb] = [px(s, 'margin-top', w) ?? 0, px(s, 'margin-bottom', w) ?? 0];
    const [pt, pr, pb, pl] = ['top', 'right', 'bottom', 'left'].map((side) => px(s, `padding-${side}`, w) ?? 0);
    let [ml, mr] = [px(s, 'margin-left', w), px(s, 'margin-right', w)];
    let own = cell ? w : px(s, 'width', w);
    if (own === null && node.tag === 'table') own = Math.min(w, columns(node).max + pl + pr);
    else if (own !== null && !cell && s['box-sizing'] !== 'border-box') own += pl + pr;
    const max = px(s, 'max-width', w);
    let bw = own ?? w - (ml ?? 0) - (mr ?? 0);
    if (max !== null) bw = Math.min(bw, max + (s['box-sizing'] === 'border-box' ? 0 : pl + pr));
    bw = Math.max(0, Math.min(bw, w));
    if ((s['margin-left'] === 'auto' && s['margin-right'] === 'auto') || (node.tag === 'table' && node.parent.tag === 'center')) ml = Math.max(0, (w - bw) / 2);
    else if (s['margin-left'] === 'auto') ml = Math.max(0, w - bw - (mr ?? 0));
    const top = y + Math.max(mt, after.margin);
    const left = x + (ml ?? 0);
    const a = alpha * (s.opacity === undefined ? 1 : Number(s.opacity) || 0);
    const mark = paints.length, boxMark = boxes.length;
    const line = /solid|dashed/.test(s['border-top'] ?? s.border ?? '') ? 1 : 0;
    let cy = top + pt + line;
    const inner = { margin: 0 };
    /** @type {Node[]} */
    let run = [];
    const runInline = () => {
      if (run.some((n) => n.kind !== 'text' || n.text.trim())) { cy = inline(run, left + pl, cy + inner.margin, Math.max(1, bw - pl - pr), s, a, depth + 1); inner.margin = 0; }
      run = [];
    };
    if (node.tag === 'tr') cy = row(node, left + pl, cy, bw - pl - pr, a, depth);
    else for (const c of node.children) {
      if (hidden(c)) continue;
      if (isBlock(c) || (c.kind === 'element' && hasBlock(c))) { runInline(); cy = block(c, left + pl, cy, Math.max(1, bw - pl - pr), a, depth + 1, inner); }
      else run.push(c);
    }
    runInline();
    if (node.tag === 'li' && paints.length > mark) { const f = paints[mark]; paints.push({ op: 'text', x: left - 16, y: f.y, w: 8, h: f.h, text: '•', font: font(s), size: parseFloat(s['font-size']), color: s.color, underline: false, alpha: a, node }); }
    const bottom = cy + inner.margin * (pb ? 1 : 0) + pb;
    const h = Math.max(bottom - top, px(s, 'height', height) ?? 0, px(s, 'min-height', height) ?? 0);
    const color = s['background-color'];
    if (color && color !== 'transparent' && node.tag !== 'body' && node.tag !== 'html') paints.splice(mark, 0, { op: 'rect', x: left, y: top, w: bw, h, color, alpha: a, node });
    if (line) paints.push({ op: 'rect', x: left, y: top, w: bw, h: 1, color: /#[0-9a-f]{3,6}/i.exec(s['border-top'] ?? s.border)?.[0] ?? '#808080', alpha: a, node });
    boxes.splice(boxMark, 0, { node, x: left, y: top, w: bw, h, depth });
    after.margin = pb ? mb : Math.max(mb, inner.margin);
    return top + h;
  }

  /** What a box would like: `max` is its width if nothing wrapped, `min` its longest word. */
  const natural = once((node) => {
    const s = styles.get(node);
    const pad = (px(s, 'padding-left', 0) ?? 0) + (px(s, 'padding-right', 0) ?? 0);
    let min = 0, max = 0, line = 0, gap = 0;
    const add = (w) => { min = Math.max(min, w); line += gap + w; gap = 0; };
    const end = () => { max = Math.max(max, line); line = gap = 0; };
    const visit = (n) => {
      if (hidden(n)) return;
      if (n.kind === 'text') {
        const f = font(styles.get(n.parent));
        for (const piece of n.text.split(/([ \t\r\n]+)/)) if (/^[ \t\r\n]/.test(piece)) gap = line && measure(' ', f); else if (piece) add(measure(piece, f));
      } else if (n.tag === 'br') end();
      else if (/^(img|input|button|textarea)$/.test(n.tag)) add(px(styles.get(n), 'width', 0) ?? (parseFloat(n.attrs.width) || (n.tag === 'img' ? 24 : 140)));
      else if (isBlock(n)) { end(); const own = n.tag === 'table' ? columns(n) : natural(n); min = Math.max(min, own.min); max = Math.max(max, own.max); }
      else n.children.forEach(visit);
    };
    node.children.forEach(visit);
    end();
    const fixed = /%$/.test(s.width ?? '') ? null : px(s, 'width', 0);
    return { min: min + pad, max: Math.max(min, fixed ?? max) + pad };
  });

  /** Measure every cell of a table first, because one long word anywhere widens the whole column. */
  const columns = once((table) => {
    /** @type {Node[][]} */ const rows = [];
    const collect = (n) => { for (const c of n.children) if (c.tag === 'tr') rows.push(cellsOf(c)); else if (/^(tbody|thead|tfoot)$/.test(c.tag)) collect(c); };
    collect(table);
    /** @type {{ min: number, max: number, percent: number, fixed: number }[]} */ const cols = [];
    const sum = (key, from = 0, to = cols.length) => cols.slice(from, to).reduce((t, c) => t + c[key], 0);
    for (const wide of [false, true]) for (const cells of rows) {
      let at = 0;
      for (const c of cells) {
        const n = span(c);
        while (cols.length < at + n) cols.push({ min: 0, max: 0, percent: 0, fixed: 0 });
        if (n > 1 === wide) {
          const own = natural(c), last = cols[at + n - 1], share = styles.get(c).width ?? '';
          last.min += Math.max(0, own.min - sum('min', at, at + n));
          last.max += Math.max(0, own.max - sum('max', at, at + n));
          if (!wide && /%$/.test(share)) last.percent = Math.max(last.percent, parseFloat(share));
          else if (!wide && parseFloat(share) > 0) last.fixed = 1;
        }
        at += n;
      }
    }
    return { cols, min: sum('min'), max: sum('max') };
  });
  const cellsOf = (row) => row.children.filter((c) => /^(td|th)$/.test(c.tag) && !hidden(c));
  const span = (cell) => Math.min(100, Math.max(1, parseInt(cell.attrs.colspan) || 1));

  /** Share `w` between the columns: everyone gets their longest word, and the rest goes to whoever has most to say. */
  function share({ cols }, w) {
    const wants = cols.map((c) => Math.max(c.min, c.percent ? (w * c.percent) / 100 : c.max));
    const [least, most] = [cols.reduce((t, c) => t + c.min, 0), wants.reduce((t, n) => t + n, 0)];
    if (most <= w) {
      const loose = cols.some((c) => !c.fixed) ? wants.map((n, i) => (cols[i].fixed ? 0 : n)) : wants;
      const total = loose.reduce((t, n) => t + n, 0);
      return wants.map((n, i) => n + (total ? (w - most) * (loose[i] / total) : 0));
    }
    const k = most > least ? Math.max(0, w - least) / (most - least) : 0;
    return cols.map((c, i) => c.min + (wants[i] - c.min) * Math.min(1, k));
  }

  /** One table row, on the columns its table worked out. */
  function row(node, x, y, w, alpha, depth) {
    let table = node.parent;
    while (table && table.tag !== 'table') table = table.parent;
    const cells = cellsOf(node);
    const widths = table ? share(columns(table), w) : cells.map(() => w / cells.length);
    let at = 0, cx = x, bottom = y;
    for (const c of cells) {
      const cw = widths.slice(at, at + span(c)).reduce((t, n) => t + n, 0);
      bottom = Math.max(bottom, block(c, cx, y, Math.max(1, cw), alpha, depth + 1, { margin: 0 }, true));
      at += span(c); cx += cw;
    }
    return bottom;
  }

  const html = root.children.find((n) => n.tag === 'html');
  const body = html?.children.find((n) => n.tag === 'body');
  const bottom = body ? block(body, 0, 0, width, 1, 0) : 0;
  const backdrop = (body && styles.get(body)['background-color']) || (html && styles.get(html)['background-color']) || '#ffffff';
  return { paints, boxes, height: Math.max(bottom, height), background: backdrop === 'transparent' ? '#ffffff' : backdrop, styles };
}
