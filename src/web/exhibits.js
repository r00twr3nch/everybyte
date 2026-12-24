import { LAYERS } from '../core/story.js';
import { hex, text } from '../core/bytes.js';
import { RecordCipher, SUITES, verifySignature } from '../core/keys.js';
import { nameText } from '../core/x509.js';
import { layout } from '../core/layout.js';
import { calm, h } from './dom.js';
import { hexView } from './hexview.js';
import { bytes as size, called } from './content/format.js';

/** @typedef {{ step: any, story: any, words: any, trace: any }} Scene */

const wires = (/** @type {Scene} */ { step, words }, options = {}) => step.packets.map((p) => hexView(p, { words, step: step.id, ...options }));

/** Several packets, one hex view: pick which one to look at. */
function picker(/** @type {Scene} */ scene, buttons) {
  const { step, words } = scene;
  const stage = h('div', {});
  const show = (i) => { buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i))); stage.replaceChildren(hexView(step.packets[i], { words, step: step.id })); };
  buttons.forEach((b, i) => b.addEventListener('click', () => show(i)));
  show(0);
  return stage;
}

function address(/** @type {Scene} */ { step, words }) {
  const goes = { 'url.scheme': 'tls', 'url.host': 'dns', 'url.port': 'tcp', 'url.path': 'http', 'url.query': 'http' };
  if (!step.data.secure) delete goes['url.scheme'];
  return [h('div', { class: 'address-parts' }, ...step.data.parts.map((p) => {
    const layer = goes[p.key];
    return h('div', { class: `part${layer ? ` l${LAYERS.indexOf(layer)}` : ' plain'}${p.implied ? ' implied' : ''}` }, h('span', { class: 'part-text' }, p.implied ?? p.text), layer && h('span', { class: 'part-to' }, words.layers[layer]));
  }))];
}

function handshake(/** @type {Scene} */ scene) {
  const { step, words } = scene;
  const arrows = step.packets.map((p) => h('button', { type: 'button', class: `arrow ${p.dir}` }, h('span', {}, p.label)));
  return [h('div', { class: 'ladder' }, h('div', { class: 'post' }, words.ui.you), h('div', { class: 'arrows' }, ...arrows), h('div', { class: 'post far' }, step.data.address)), picker(scene, arrows)];
}

function secrets(/** @type {Scene} */ scene) {
  const { step: { data }, words: { ui } } = scene;
  const box = (label, value, cls = '') => h('div', { class: `secret ${cls}` }, h('b', {}, label), h('code', {}, hex(value.subarray(0, 32), ' ')));
  return [
    h('div', { class: 'family' },
      box(ui.shared, data.secrets.shared, 'root'), box(ui.handshakeSecret, data.handshake), box(ui.masterSecret, data.master),
      box(ui.clientKeys, data.secrets.clientApplication, 'leaf'), box(ui.serverKeys, data.secrets.serverApplication, 'leaf')),
    ...wires(scene),
  ];
}

function chain(/** @type {Scene} */ scene) {
  const { step: { data }, words } = scene;
  const { ui } = words;
  const day = (d) => d.toLocaleDateString(words.code, { year: 'numeric', month: 'short', day: 'numeric' });
  const cards = data.path.map((c, i) => {
    const parent = data.path[i + 1];
    const state = h('p', { class: 'check' }, parent ? ui.checking : data.trust.root ? ui.trusted : '');
    if (parent) verifySignature(c.signatureAlgorithm, parent, c.signature, c.tbs).then((ok) => { state.textContent = ok ? ui.verified : ui.bad; state.classList.add(ok ? 'ok' : 'no'); }).catch(() => { state.textContent = ''; });
    else if (data.trust.root) state.classList.add('ok');
    return h('li', {}, h('b', {}, nameText(c.subject)), h('span', {}, `${c.key.type === 'EC' ? c.key.curve : `${c.key.type} ${c.key.bits}`}, ${day(c.validity.from)} – ${day(c.validity.to)}`), state);
  });
  return [h('ol', { class: 'chain' }, ...cards), ...wires(scene)];
}

function several(/** @type {Scene} */ scene) {
  const buttons = scene.step.packets.map((p) => h('button', { type: 'button' }, `${called(scene.words, p.label)}, ${scene.words.ui[p.dir]}`));
  return [h('div', { class: 'toggle wide', role: 'group' }, ...buttons), picker(scene, buttons)];
}

/** Flip a bit in the real ciphertext and let WebCrypto say what it thinks of that. */
function experiment(/** @type {Scene} */ { step, words, trace }) {
  const { ui } = words;
  const packet = step.packets[0];
  if (!packet.wire) return [];
  const original = packet.wire.bytes;
  const before = trace.tls.records.slice(0, packet.record).filter((r) => r.dir === 'out' && r.bytes[0] === 23).length;
  let flipped = false;
  const out = h('pre', { class: 'message' });
  const verdict = h('p', { class: 'verdict' });
  const button = h('button', { type: 'button', class: 'act' }, ui.flip);
  const run = async () => {
    const record = original.slice();
    if (flipped) record[5 + Math.floor((record.length - 21) / 2)] ^= 1;
    const cipher = await RecordCipher.create(SUITES[trace.tls.suite], trace.tls.secrets.clientApplication);
    cipher.sequence = Math.max(0, before - 1); // the first encrypted record was our Finished, under another key
    try { out.textContent = text((await cipher.open(record)).content).trimEnd(); verdict.textContent = ui.intact; } catch { out.textContent = Array.from(record.subarray(5, 5 + packet.bytes.length), (b) => (b > 32 && b < 127 ? String.fromCharCode(b) : '·')).join('').replace(/(.{44})/g, '$1\n'); verdict.textContent = `${ui.flipped} ${(original.length - 5) * 8}. ${ui.broken}`; }
    box.classList.toggle('broken', flipped);
    button.textContent = flipped ? ui.unflip : ui.flip;
  };
  button.addEventListener('click', () => { flipped = !flipped; run(); });
  const box = h('div', { class: 'experiment' }, out, h('div', { class: 'experiment-side' }, verdict, button));
  run();
  return [box];
}

function squeeze(/** @type {Scene} */ scene) {
  const { data } = scene.step;
  const max = Math.max(data.wire, data.size, 1);
  const bar = (label, n, cls) => h('div', { class: `bar ${cls}` }, h('span', { style: { width: `${Math.max(0.5, (n / max) * 100)}%` } }), h('b', {}, size(n)), h('small', {}, label));
  return [...(data.encoding ? [h('div', { class: 'bars' }, bar(scene.words.ui.wire, data.wire, 'thin'), bar('HTML', data.size, 'full'))] : []), ...wires(scene)];
}

function tree(/** @type {Scene} */ { story }) {
  const source = h('pre', { class: 'source', tabindex: 0 });
  const cut = Math.min(story.html.length, 6000);
  const code = story.html.slice(0, cut);
  const mark = (from, to) => {
    const [a, b] = [Math.min(from, cut), Math.min(to, cut)];
    const m = h('mark', {}, code.slice(a, b));
    source.replaceChildren(code.slice(0, a), m, code.slice(b));
    const top = m.offsetTop - source.clientHeight / 3;
    source.scrollTo({ top: Math.max(0, top), behavior: calm() ? 'auto' : 'smooth' });
  };
  const list = h('ul', { class: 'tree', tabindex: 0 });
  const rows = [];
  let left = 400;
  const add = (node, depth) => {
    for (const n of node.children) {
      if (left <= 0) return;
      if (n.kind === 'doctype' || n.kind === 'comment' || (n.kind === 'text' && !n.text.trim())) continue;
      left--;
      const attrs = Object.entries(n.attrs ?? {}).slice(0, 2).map(([k, v]) => ` ${k}${v ? `="${v.length > 22 ? `${v.slice(0, 22)}…` : v}"` : ''}`).join('');
      const words = n.kind === 'text' ? n.text.trim().replace(/\s+/g, ' ') : '';
      const row = h('li', { style: { '--d': depth }, class: n.kind }, h('span', {}, n.kind === 'text' ? (words.length > 48 ? `${words.slice(0, 48)}…` : words) : n.tag), attrs && h('small', {}, attrs));
      const show = () => { for (const r of rows) r.classList.remove('on'); row.classList.add('on'); mark(n.start, n.end); };
      row.addEventListener('pointerenter', show); row.addEventListener('click', show);
      rows.push(row); list.append(row);
      if (n.kind === 'element') add(n, depth + 1);
    }
  };
  add(story.root, 0);
  requestAnimationFrame(() => mark(0, 0));
  return [h('div', { class: 'sprout' }, source, list)];
}

const ratio = () => Math.min(3, devicePixelRatio || 1);
const pen = document.createElement('canvas').getContext('2d');
const measure = (t, font) => { pen.font = font; return pen.measureText(t).width; };

function paint(canvas, plan, { width, view, count = Infinity, outlines = false }) {
  const height = Math.min(plan.height, 1400);
  const k = view / width;
  canvas.width = view * ratio(); canvas.height = Math.min(height * k, 520) * ratio();
  canvas.style.width = `${view}px`; canvas.style.height = `${Math.min(height * k, 520)}px`;
  const c = canvas.getContext('2d');
  c.scale(k * ratio(), k * ratio());
  c.fillStyle = '#fff'; c.fillRect(0, 0, width, height); c.fillStyle = plan.background; c.fillRect(0, 0, width, height);
  c.textBaseline = 'alphabetic';
  for (const p of plan.paints.slice(0, count)) {
    c.globalAlpha = outlines ? p.alpha * 0.45 : p.alpha; c.fillStyle = '#000'; c.fillStyle = p.color;
    if (p.op === 'rect') c.fillRect(p.x, p.y, p.w, p.h);
    else { c.font = p.font; const base = p.y + p.h / 2 + p.size * 0.34; c.fillText(p.text, p.x, base); if (p.underline) c.fillRect(p.x, base + p.size * 0.12, p.w, Math.max(1, p.size / 16)); }
  }
  c.globalAlpha = 1;
  if (outlines) {
    const colours = getComputedStyle(document.documentElement);
    for (const b of plan.boxes) { const col = colours.getPropertyValue(`--c${b.depth % 8}`); c.strokeStyle = col; c.lineWidth = 1.5 / Math.min(1, k); c.strokeRect(b.x + 0.75, b.y + 0.75, Math.max(0, b.w - 1.5), Math.max(0, b.h - 1.5)); }
  }
}

/** Draw again when an element gets wider or narrower. Drawing changes its height, and that must not start another round. */
function onWidth(el, run) {
  let last = -1;
  new ResizeObserver(([{ contentRect: { width } }]) => { if (width !== last) { last = width; requestAnimationFrame(run); } }).observe(el);
}

function boxes(/** @type {Scene} */ { story, words: { ui } }) {
  const canvas = h('canvas', { class: 'page-canvas', role: 'img', 'aria-label': ui.outlines });
  const wrap = h('div', { class: 'canvas-wrap' }, canvas);
  const range = h('input', { type: 'range', min: 280, max: 1200, value: Math.min(900, Math.max(320, innerWidth - 32)), id: 'win' });
  const out = h('output', { for: 'win' });
  const run = () => {
    const width = Number(range.value);
    out.textContent = `${width} px`;
    const room = wrap.clientWidth || 800;
    const plan = layout(story.root, { width, height: 640, measure });
    paint(canvas, plan, { width, view: Math.min(room, width), outlines: true });
  };
  range.addEventListener('input', run);
  onWidth(wrap, run);
  return [h('div', { class: 'control' }, h('label', { for: 'win' }, ui.width), range, out), wrap];
}

function pixels(/** @type {Scene} */ { story, words: { ui }, step }) {
  const canvas = h('canvas', { class: 'page-canvas', role: 'img', 'aria-label': story.target.host });
  const wrap = h('div', { class: 'canvas-wrap' }, canvas);
  const range = h('input', { type: 'range', min: 0, max: 1, value: 0, id: 'ops' });
  const out = h('output', { for: 'ops' });
  let plan, width, frame = 0;
  const draw = () => { const n = Number(range.value); out.textContent = `${n} / ${plan.paints.length}`; paint(canvas, plan, { width, view: wrap.clientWidth || 800, count: n }); };
  const measureAll = () => { width = Math.max(560, Math.min(1000, wrap.clientWidth || 900)); plan = layout(story.root, { width, height: 560, measure }); range.max = String(plan.paints.length); };
  const play = () => {
    cancelAnimationFrame(frame);
    const total = plan.paints.length;
    if (calm()) { range.value = String(total); return draw(); }
    const start = performance.now();
    const took = Math.min(2600, 700 + total * 12);
    const tick = (t) => { const k = Math.min(1, (t - start) / took); range.value = String(Math.round(k * total)); draw(); if (k < 1) frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
  };
  range.addEventListener('input', () => { cancelAnimationFrame(frame); draw(); });
  let ready = false;
  onWidth(wrap, () => { measureAll(); if (!ready) { ready = true; play(); } else { range.value = String(plan.paints.length); draw(); } });
  const files = step.data.resources;
  return [
    h('div', { class: 'control' }, h('label', { for: 'ops' }, ui.items), range, out, h('button', { type: 'button', class: 'act', onclick: play }, ui.play)), wrap,
    ...(files.length ? [h('ul', { class: 'files' }, ...files.slice(0, 12).map((f) => h('li', {}, f.url.length > 64 ? `…${f.url.slice(-62)}` : f.url)), files.length > 12 ? h('li', {}, `+ ${files.length - 12}`) : null)] : []),
  ];
}

const EXHIBITS = {
  key: (s) => wires(s, { large: true }), url: address, connect: handshake, agree: secrets, certificate: chain, proof: several,
  request: (s) => [...experiment(s), ...wires(s)], unpack: squeeze, tree, boxes, pixels,
};

/** @param {Scene} scene @returns {Node[]} */
export const exhibit = (scene) => (EXHIBITS[scene.step.id] ?? ((s) => wires(s)))(scene);
