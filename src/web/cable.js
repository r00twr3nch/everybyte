import { LAYERS } from '../core/story.js';
import { h } from './dom.js';

/**
 * A ribbon cable whose wires leave one by one, each to its own label.
 * `turns` lists where wire i ends. The first wire to leave sits closest to the
 * labels, so none of them ever has to cross another.
 * @param {SVGElement} svg
 * @param {{ x: number, y: number }[]} turns
 * @param {{ pitch?: number, reached?: number, height: number }} options
 */
export function drawRail(svg, turns, { pitch = 9, reached = LAYERS.length, height }) {
  const n = LAYERS.length;
  const r = 14;
  svg.replaceChildren(...turns.map(({ x, y }, i) => {
    const from = pitch / 2 + (n - 1 - i) * pitch;
    return h('path', { d: `M${from} 0V${y - r}Q${from} ${y} ${from + r} ${y}H${x}`, class: `wire l${i}${i <= reached ? ' lit' : ''}${i === reached ? ' now' : ''}` });
  }).reverse());
  svg.setAttribute('height', String(height));
}

/**
 * The same cable on the front page, starting at the Enter key.
 * Wide screens: down past the key, around the corner, and out to seven labels in a row.
 * Narrow screens: the labels are stacked, and each wire simply turns left at its own line.
 */
export function drawHarness(svg, { width, height, from, ends, drop, stacked = false, pitch = 11 }) {
  const n = LAYERS.length;
  const r = 12;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', String(width)); svg.setAttribute('height', String(height));
  svg.replaceChildren(...ends.map(({ x, y }, i) => {
    const down = from - ((n - 1) / 2 - i) * pitch;
    const across = drop + i * pitch;
    const bend = 14 + i * pitch;
    const d = stacked
      ? `M${down} 0V${y - r}Q${down} ${y} ${down - r} ${y}H${x}`
      : `M${down} 0V${across - bend}Q${down} ${across} ${down - bend} ${across}H${x + r}Q${x} ${across} ${x} ${across + r}V${y}`;
    return h('path', { d, class: `wire lit l${i}`, pathLength: 1 });
  }));
}
