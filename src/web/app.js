import { decode, encode, keylog } from '../core/trace.js';
import { LAYERS, tell } from '../core/story.js';
import { normalize } from '../core/url.js';
import { toPcapng } from '../core/pcapng.js';
import { ms } from './content/format.js';
import en from './content/en.js';
import tr from './content/tr.js';
import { $, calm, h } from './dom.js';
import { drawHarness, drawRail } from './cable.js';
import { exhibit } from './exhibits.js';
import { lookup } from './live.js';
import { strip } from './strip.js';

const REPO = 'https://github.com/r00twr3nch/everybyte';
const COMMAND = 'npx github:r00twr3nch/everybyte';
const LANGUAGES = { en, tr };

const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
let words = LANGUAGES[store.get('lang') ?? ''] ?? (navigator.language?.startsWith('tr') ? tr : en);
const theme = store.get('theme');
if (theme) document.documentElement.dataset.theme = theme;

/** @type {{ id: string, url: string, host: string, total: number, marks: any }[]} */
let recordings = [];
/** @type {{ id: string, trace: any, story: any, index: number, clock: any, shown?: number } | null} */
let open = null;
let typed = '';

const top = $('header.top'), main = $('main'), dock = $('footer.dock');
const change = (fn) => (/** @type {any} */ (document).startViewTransition && !calm() ? /** @type {any} */ (document).startViewTransition(fn) : fn());
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

/** Find the recording for whatever someone typed. "github.com" and "https://github.com/" are the same wish. */
function find(input) {
  let url;
  try { url = normalize(input); } catch (e) { return { error: e.message }; }
  const bare = (s) => s.replace(/^www\./, '');
  const hit = recordings.find((r) => r.url === url.href) ?? recordings.find((r) => bare(r.host) === bare(url.hostname) && (url.pathname === '/' || new URL(r.url).pathname === url.pathname));
  return { id: hit?.id ?? encodeURIComponent(input.trim().replace(/^https:\/\//, '').replace(/\/$/, '')) };
}

/** @param {boolean} big @param {Element | null} [chips] */
function addressForm(big, chips = null) {
  const input = h('input', { type: 'text', inputmode: 'url', name: 'address', value: typed || open?.story.target.host || recordings[0]?.host || 'example.com', 'aria-label': words.ui.address, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const error = h('p', { class: 'error', role: 'alert' });
  const key = h('button', { type: 'submit', class: big ? 'keycap' : 'go', 'aria-label': big ? `${words.ui.enter}, ${words.ui.go}` : words.ui.go }, big ? h('span', {}, words.ui.enter) : null, h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d: 'M19 5v6a3 3 0 0 1-3 3H6m4-4-4 4 4 4' })));
  const form = h('form', { class: big ? 'launch' : 'launch small', onsubmit: async (e) => {
    e.preventDefault();
    typed = input.value;
    const { id, error: why } = find(input.value);
    if (why) { error.textContent = why; input.focus(); return; }
    if (big && !calm()) { key.classList.add('down'); document.body.classList.add('sending'); await new Promise((r) => setTimeout(r, 520)); document.body.classList.remove('sending'); }
    go(`#/${id}`);
  } }, h('div', { class: 'field' }, input), key, chips, error);
  input.addEventListener('input', () => { error.textContent = ''; });
  return form;
}

function drawTop() {
  document.documentElement.lang = words.code;
  document.title = open ? `${open.story.target.host}, everybyte` : `everybyte. ${words.ui.title}`;
  top.classList.toggle('with-address', !!open);
  top.replaceChildren(
    h('a', { class: 'brand', href: '#/' }, 'everybyte'),
    open ? addressForm(false) : h('span', {}),
    h('nav', {},
      ...Object.values(LANGUAGES).map((l) => h('button', { type: 'button', class: 'quiet', lang: l.code, 'aria-pressed': String(l === words), 'aria-label': `${l.code.toUpperCase()}, ${l.name}`, onclick: () => { words = l; store.set('lang', l.code); draw(); } }, l.code.toUpperCase())),
      h('button', { type: 'button', class: 'quiet round', 'aria-label': words.ui.theme, onclick: () => {
        const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
        document.documentElement.dataset.theme = dark ? 'light' : 'dark'; store.set('theme', dark ? 'light' : 'dark');
      } }, h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('circle', { cx: 12, cy: 12, r: 8 }), h('path', { d: 'M12 4a8 8 0 0 1 0 16z', class: 'fill' }))),
      h('a', { class: 'quiet round', href: REPO, 'aria-label': words.ui.source }, h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { class: 'fill', d: 'M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.8c-2.8.6-3.4-1.2-3.4-1.2-.4-1.1-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.2-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.500 9.500 0 0 1 5 0c1.900-1.300 2.800-1 2.800-1 .5 1.400.2 2.500.1 2.700.6.7 1 1.600 1 2.700 0 3.900-2.300 4.700-4.600 5 .4.3.7.9.7 1.900v2.700c0 .300.2.600.7.500A10 10 0 0 0 12 2z' })))),
  );
}

const commandLine = (text) => {
  const button = h('button', { type: 'button', class: 'quiet', onclick: async () => { try { await navigator.clipboard.writeText(text); button.textContent = words.ui.copied; setTimeout(() => { button.textContent = words.ui.copy; }, 1600); } catch { /* the text is selectable */ } } }, words.ui.copy);
  return h('div', { class: 'command' }, h('code', { tabindex: 0 }, text), button);
};

function drawHome() {
  const { ui, layers } = words;
  const svg = h('svg', { class: 'harness', 'aria-hidden': 'true' });
  const ends = h('ol', { class: 'ends' }, ...LAYERS.map((l, i) => h('li', { class: `l${i}` }, h('b', {}, layers[l]), h('span', {}))));
  const chips = h('ul', { class: 'sites', 'aria-label': ui.recorded }, ...recordings.map((r) => h('li', {}, h('button', { type: 'button', onclick: () => { typed = r.host; form.querySelector('input').value = r.host; times(r); form.querySelector('.keycap').focus(); } }, r.host))));
  const form = addressForm(true, chips);
  const times = (r) => ends.querySelectorAll('span').forEach((s, i) => { const m = r?.marks[LAYERS[i]]; s.textContent = m ? ms(m[1] - m[0]) : ''; });
  main.className = 'home';
  main.replaceChildren(
    h('h1', {}, ...ui.title.split(/(?<=\.) /).map((line) => h('span', {}, `${line} `))),
    h('p', { class: 'lede' }, ui.lede),
    form,
    h('div', { class: 'loom' }, svg, ends),
    h('div', { class: 'terminal' }, h('p', {}, ui.cli), commandLine(`${COMMAND} example.com`)),
  );
  times(recordings[0]);
  dock.replaceChildren();
  const fit = () => {
    const loom = svg.parentElement.getBoundingClientRect();
    const key = form.querySelector('.keycap').getBoundingClientRect();
    if (!loom.width) return;
    const top = key.bottom - 4;
    const stacked = matchMedia('(max-width: 620px)').matches;
    svg.style.top = `${top - loom.top}px`;
    const at = [...ends.children].map((li) => {
      const box = li.getBoundingClientRect();
      if (!stacked) return { x: box.left - loom.left + 5, y: box.top - top };
      const text = li.lastElementChild.textContent ? li.lastElementChild : li.firstElementChild;
      return { x: text.getBoundingClientRect().right - loom.left + 12, y: box.top + box.height / 2 - top };
    });
    drawHarness(svg, { width: loom.width, height: loom.bottom - top, from: key.left + key.width / 2 - loom.left, ends: at, drop: Math.max(chips.getBoundingClientRect().bottom - top + 22, 40), stacked });
  };
  requestAnimationFrame(fit);
  new ResizeObserver(fit).observe(main);
  document.fonts?.ready.then(fit);
}

function drawStory() {
  const { story, trace, index } = open;
  const step = story.steps[index];
  const say = words.steps[step.id];
  const { ui } = words;
  const reached = LAYERS.indexOf(step.layer);
  const cable = h('svg', { class: 'cable', width: 74, 'aria-hidden': 'true' });
  const groups = LAYERS.map((l) => ({ l, steps: story.steps.map((s, i) => ({ s, i })).filter(({ s }) => s.layer === l) }));
  const rail = h('nav', { class: 'rail', 'aria-label': ui.timeline }, cable, h('ol', {}, ...groups.map(({ l, steps }, i) => h('li', { class: `l${i}${steps.length ? '' : ' none'}` }, h('b', {}, words.layers[l]), h('ol', {}, ...steps.map(({ s, i: k }) => h('li', {}, h('a', { href: `#/${open.id}/${s.id}`, 'aria-current': k === index ? 'step' : null }, words.steps[s.id].title(s.data)))))))));
  const title = h('h1', { tabindex: -1 }, say.title(step.data));
  const last = index === story.steps.length - 1;
  const stage = h('article', { class: `stage l${reached}`, 'data-step': `${open.id}/${step.id}` },
    h('p', { class: 'when' }, h('b', { class: 'layer' }, words.layers[step.layer]), h('span', {}, `${ui.step(index + 1, story.steps.length)}${step.until ? `, ${ms(step.until)}` : ''}`)),
    title,
    h('div', { class: 'say' }, ...[...say.text(step.data), ...(say.web?.(step.data) ?? [])].map((p) => h('p', {}, p))),
    ...(step.id === 'stopped' && step.data.layer === 'browser' ? [commandLine(`${COMMAND} ${story.target.host} --open`)] : []),
    ...exhibit({ step, story, words, trace }),
    ...(last && trace.tcp ? [h('div', { class: 'takeaway' }, h('h2', {}, `${ui.summary}: ${ms(story.total)}`), h('p', {}, ui.from(trace.vantage, new Date(trace.capturedAt).toLocaleDateString(words.code, { dateStyle: 'long' }))), h('div', {}, ...downloads(trace, story.target.host)))] : []),
  );
  main.className = 'playing';
  main.replaceChildren(rail, stage);
  open.clock = strip(story, words, (i) => seek(i));
  dock.replaceChildren(
    h('button', { type: 'button', class: 'move', disabled: index === 0, onclick: () => seek(index - 1) }, ui.back),
    open.clock.el,
    last ? h('button', { type: 'button', class: 'move next', onclick: () => { typed = ''; go('#/'); } }, ui.again) : h('button', { type: 'button', class: 'move next', onclick: () => seek(index + 1) }, ui.next),
  );
  const before = open.shown ?? step.at;
  open.clock.move(before);
  requestAnimationFrame(() => requestAnimationFrame(() => open?.clock.move(step.until)));
  open.shown = step.until;
  const wire = () => {
    const box = rail.getBoundingClientRect();
    const labels = [...rail.querySelectorAll(':scope > ol > li > b')].map((b) => { const r = b.getBoundingClientRect(); return { x: 74, y: r.top - box.top + r.height / 2 }; });
    if (box.width) drawRail(cable, labels, { reached, height: rail.scrollHeight });
  };
  wire();
  document.fonts?.ready.then(wire);
  new ResizeObserver(wire).observe(rail);
  rail.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  scrollTo({ top: 0 });
  title.focus({ preventScroll: true });
}

function downloads(trace, host) {
  const { ui } = words;
  const save = (name, type, make) => h('button', { type: 'button', class: 'act', onclick: () => { const a = h('a', { href: URL.createObjectURL(new Blob([make()], { type })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); } }, ui[/pcap/.test(name) ? 'pcap' : /json/.test(name) ? 'json' : 'keylog']);
  return [save(`${host}.pcapng`, 'application/octet-stream', () => toPcapng(trace)), save(`${host}.json`, 'application/json', () => JSON.stringify(encode(trace))), ...(trace.tls ? [save(`${host}.log`, 'text/plain', () => keylog(trace))] : [])];
}

const seek = (i) => { const s = open?.story.steps[i]; if (s) go(`#/${open.id}/${s.id}`); };
const draw = () => { drawTop(); if (open) drawStory(); else drawHome(); };

async function load(id) {
  const known = id === 'local' || recordings.some((r) => r.id === id);
  if (!known) return /** @type {any} */ (await lookup(decodeURIComponent(id)));
  const res = await fetch(`traces/${id}.json`);
  if (!res.ok) throw new Error(String(res.status));
  return decode(await res.json());
}

let ticket = 0;
async function route() {
  const [, id, wanted] = location.hash.split('/');
  const mine = ++ticket;
  if (!id) { open = null; return change(draw); }
  if (open?.id !== id) {
    try {
      const trace = await load(id);
      const story = await tell(trace);
      if (mine !== ticket) return;
      open = { id, trace, story, index: 0, clock: null };
      if (find(typed).id !== id) typed = ''; // arrived by a link or the back button, not by typing
    } catch (e) {
      if (mine !== ticket) return;
      open = null; draw();
      $('.error').textContent = e instanceof TypeError && /address|search|speaks/.test(e.message) ? e.message : words.ui.failedLoad;
      return;
    }
    open.index = Math.max(0, open.story.steps.findIndex((s) => s.id === wanted));
    return change(draw);
  }
  open.index = Math.max(0, open.story.steps.findIndex((s) => s.id === wanted));
  draw();
}

addEventListener('hashchange', route);
addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
  const target = /** @type {HTMLElement} */ (e.target);
  const busy = target.closest?.('input, button, a, select, textarea');
  if (!open) { if (e.key === 'Enter' && !busy) /** @type {HTMLFormElement} */ ($('form.launch')).requestSubmit(); return; }
  if (target.closest?.('input')) return;
  if (e.key === 'ArrowRight' || (e.key === 'Enter' && !busy)) seek(Math.min(open.index + 1, open.story.steps.length - 1));
  else if (e.key === 'ArrowLeft') seek(open.index - 1);
});

try { recordings = await (await fetch('traces/index.json')).json(); } catch { recordings = []; }
await route();
document.documentElement.dataset.ready = '';
