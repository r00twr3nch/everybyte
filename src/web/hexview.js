import { hex, leaves } from '../core/bytes.js';
import { h } from './dom.js';
import { called, explain } from './content/format.js';

const PAGE = 256;
const printable = (b) => (b > 32 && b < 127 ? String.fromCharCode(b) : b === 32 ? '\u00a0' : '·');

/** Which byte range the story is about, so the inspector opens on something worth reading. */
const FOCUS = {
  key: ['hid.key'], ask: ['dns.name'], answer: ['dns.a', 'dns.aaaa'], connect: ['ip.destination'], hello: ['tls.sni', 'tls.publickey'], agree: ['tls.publickey'],
  certificate: ['x509.issuer'], proof: ['tls.signature'], request: ['http.header.host'], response: ['http.status'], unpack: ['gzip.magic', 'http.body'],
};

/** Path from the outermost field down to the one that holds byte `i`. */
function trail(fields, i) {
  const hit = fields.find((f) => i >= f.start && i < f.end);
  return hit ? [hit, ...(hit.children ? trail(hit.children, i) : [])] : [];
}

/**
 * Bytes you can point at. Fields take the colours of a ribbon cable in order,
 * and a field that spans several bytes is drawn as one unbroken wire.
 * @param {import('../core/story.js').Packet} packet
 * @param {{ words: any, step: string, large?: boolean }} options
 */
export function hexView(packet, { words, step, large = false }) {
  const { ui } = words;
  let view = { bytes: packet.bytes, fields: packet.fields };
  let limit = PAGE;
  let selected = -1;

  const grid = h('div', { class: 'grid', tabindex: 0, role: 'group', 'aria-label': `${called(words, packet.label)}, ${packet.bytes.length} byte` });
  const inspector = h('div', { class: 'inspector', 'aria-live': 'polite' });
  const foot = h('div', { class: 'hex-foot' });
  const tabs = packet.wire && h('div', { class: 'toggle', role: 'group', 'aria-label': called(words, packet.label) },
    ...[[ui.wire, packet.wire], [ui.opened, { bytes: packet.bytes, fields: packet.fields }]].map(([label, next], i) => h('button', {
      type: 'button', 'aria-pressed': String(i === 1),
      onclick: (e) => { for (const b of tabs.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); view = /** @type {any} */ (next); limit = PAGE; selected = -1; el.classList.toggle('sealed', i === 0); draw(); select(first()); },
    }, label)));
  const el = h('section', { class: `hex${large ? ' large' : ''}` },
    h('header', { class: 'hex-head' },
      h('h2', {}, called(words, packet.label)),
      h('span', { class: `origin ${packet.origin}`, title: packet.origin === 'recorded' ? ui.recordedNote : ui.rebuiltNote }, packet.origin === 'recorded' ? ui.recordedBytes : ui.rebuiltBytes),
      tabs),
    h('div', { class: 'hex-body' }, h('div', { class: 'grid-wrap' }, grid, foot), inspector));

  let flat = [];
  const first = () => { const want = FOCUS[step] ?? []; for (const key of want) { const i = flat.findIndex((f) => f.key === key); if (i >= 0) return i; } return 0; };

  function draw() {
    flat = leaves(view.fields).filter((f) => f.end > f.start);
    const shown = Math.min(limit, view.bytes.length);
    const cells = [], chars = [];
    let at = 0;
    for (let i = 0; i < shown; i++) {
      while (at < flat.length - 1 && i >= flat[at].end) at++;
      const f = flat[at];
      const edge = f && `${i === f.start ? ' s' : ''}${i === f.end - 1 ? ' e' : ''}`;
      cells.push(`<span class="b w${at % 8}${edge ?? ''}" data-f="${at}">${hex(view.bytes.subarray(i, i + 1))}</span>`);
      const c = printable(view.bytes[i]);
      chars.push(`<span class="a" data-f="${at}">${c === '<' ? '&lt;' : c === '&' ? '&amp;' : c}</span>`);
    }
    const rows = [];
    for (let r = 0; r < shown; r += 16) rows.push(`<div class="row"><span class="off" aria-hidden="true">${r.toString(16).padStart(4, '0')}</span><span class="bytes">${cells.slice(r, r + 16).join('')}</span><span class="chars" aria-hidden="true">${chars.slice(r, r + 16).join('')}</span></div>`);
    grid.innerHTML = rows.join('');
    const rest = view.bytes.length - shown;
    foot.replaceChildren(...(rest > 0 ? [h('button', { type: 'button', class: 'quiet', onclick: () => { limit = Math.min(view.bytes.length, limit + 2048); draw(); select(selected); } }, ui.more(rest))] : []));
  }

  function select(i, { scroll = false } = {}) {
    if (!flat.length) return;
    selected = Math.max(0, Math.min(flat.length - 1, i));
    const f = flat[selected];
    for (const n of grid.querySelectorAll('.on')) n.classList.remove('on');
    const cells = grid.querySelectorAll(`[data-f="${selected}"]`);
    for (const n of cells) n.classList.add('on');
    if (scroll) cells[0]?.scrollIntoView({ block: 'nearest' });
    const path = trail(view.fields, f.start).slice(0, -1).map((p) => called(words, p.name));
    const size = f.end - f.start;
    const note = explain(words, f.key);
    inspector.style.setProperty('--wire', `var(--c${selected % 8})`);
    inspector.replaceChildren(
      ...(path.length ? [h('p', { class: 'path' }, path.join(' › '))] : []),
      h('h3', {}, called(words, f.name)),
      ...(f.value ? [h('p', { class: 'value' }, f.value.length > 140 ? `${f.value.slice(0, 140)}…` : f.value)] : []),
      ...(note ? [h('p', { class: 'note' }, note)] : []),
      h('p', { class: 'range' }, size === 1 ? `byte ${f.start}` : `byte ${f.start}–${f.end - 1}`),
    );
  }

  grid.addEventListener('pointerover', (e) => { const f = /** @type {HTMLElement} */ (e.target).dataset?.f; if (f !== undefined && Number(f) !== selected) select(Number(f)); });
  grid.addEventListener('click', (e) => { const f = /** @type {HTMLElement} */ (e.target).dataset?.f; if (f !== undefined) select(Number(f)); });
  grid.addEventListener('keydown', (e) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!by) return;
    e.preventDefault(); e.stopPropagation();
    select(selected + by, { scroll: true });
  });
  draw();
  select(first());
  return el;
}
