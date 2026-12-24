import { hex, leaves } from '../core/bytes.js';
import { LAYERS } from '../core/story.js';
import { called } from '../web/content/format.js';

/** The colours of a ribbon cable, in the order they come. The web page uses the same ones. */
/** @type {[number, number, number][]} */
export const RIBBON = [[156, 98, 62], [226, 62, 48], [240, 131, 43], [240, 200, 40], [60, 160, 85], [50, 120, 200], [135, 90, 175], [142, 148, 153]];

/** @param {boolean} on */
export const palette = (on) => {
  const wrap = (open) => (s) => (on ? `\x1b[${open}m${s}\x1b[0m` : String(s));
  return { bold: wrap('1'), dim: wrap('2'), rgb: ([r, g, b]) => wrap(`38;2;${r};${g};${b}`), bg: ([r, g, b]) => wrap(`48;2;${r};${g};${b};38;2;255;255;255`), red: wrap('31'), green: wrap('32') };
};

/** Break a paragraph at `width`, keeping the first line's indent on the rest. */
export function fold(text, width, indent = '') {
  const lines = [''];
  for (const word of text.split(' ')) { if ((lines.at(-1) + word).length > width && lines.at(-1)) lines.push(''); lines[lines.length - 1] += (lines.at(-1) ? ' ' : '') + word; }
  return lines.map((l) => indent + l).join('\n');
}

/** A hex dump in which every field has its own colour. */
export function dump(packet, c, { limit = 96, indent = '' } = {}) {
  const flat = leaves(packet.fields);
  const colour = (i) => { const at = flat.findIndex((f) => i >= f.start && i < f.end); return at < 0 ? RIBBON[7] : RIBBON[at % RIBBON.length]; };
  const out = [];
  const shown = Math.min(limit, packet.bytes.length);
  for (let row = 0; row < shown; row += 16) {
    const slice = packet.bytes.subarray(row, Math.min(shown, row + 16));
    const cells = Array.from(slice, (b, i) => c.rgb(colour(row + i))(hex(Uint8Array.of(b)))).join(' ');
    const chars = Array.from(slice, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '·')).join('');
    out.push(`${indent}${c.dim(row.toString(16).padStart(4, '0'))}  ${cells}${'   '.repeat(16 - slice.length)}  ${c.dim(chars)}`);
  }
  if (packet.bytes.length > shown) out.push(`${indent}${c.dim(`      + ${packet.bytes.length - shown} bytes`)}`);
  return out.join('\n');
}

/**
 * The same story the web page tells, for people who live in a terminal.
 * @param {Awaited<ReturnType<typeof import('../core/story.js').tell>>} story
 * @param {any} words one of the files in src/web/content
 */
export function render(story, words, { color = true, width = 80, showBytes = false } = {}) {
  const c = palette(color);
  const out = [''];
  const total = Math.max(story.total, 0.001);
  const bar = Math.max(20, Math.min(width - 4, 100));
  let layer = '';
  for (const [i, step] of story.steps.entries()) {
    const shade = RIBBON[LAYERS.indexOf(step.layer) % RIBBON.length];
    if (step.layer !== layer) { layer = step.layer; out.push(`  ${c.bg(shade)(` ${words.layers[layer]} `)}`); }
    const say = words.steps[step.id];
    const time = `${step.until.toFixed(1)} ms`.padStart(10);
    const tick = c.rgb(shade)('│');
    out.push(`  ${tick} ${c.dim(time)}  ${step.id === 'stopped' ? c.red(say.title(step.data)) : c.bold(say.title(step.data))}`);
    const indent = `  ${tick}             `;
    for (const p of say.text(step.data)) out.push(fold(p, Math.min(72, width - 18), indent));
    if (showBytes) for (const p of step.packets) out.push(`${indent}`, `${indent}${c.dim(`${called(words, p.label)}, ${p.bytes.length} bytes, ${p.origin}`)}`, dump(p, c, { indent }));
    out.push(i < story.steps.length - 1 && story.steps[i + 1].layer === layer ? `  ${tick}` : '');
  }
  if (total > 0.01 && story.steps.at(-1).id !== 'stopped') {
    const cells = Array.from({ length: bar }, (_, i) => { const t = (i / bar) * total; const s = story.steps.filter((x) => x.at <= t && x.until > x.at).at(-1) ?? story.steps[2] ?? story.steps[0]; return c.rgb(RIBBON[LAYERS.indexOf(s.layer) % RIBBON.length])('█'); });
    out.push(`  ${cells.join('')}`, `  ${c.bold(`${total.toFixed(1)} ms`)} ${c.dim(words.ui.summary.toLowerCase())}`, '');
  }
  return out.join('\n');
}
