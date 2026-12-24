import { LAYERS } from '../core/story.js';
import { h } from './dom.js';
import { ms } from './content/format.js';

/** The clock at the bottom: every packet at the moment it moved, sent ones up, received ones down. */
export function strip(story, words, onseek) {
  const total = Math.max(story.total, 0.001);
  const at = (t) => `${Math.min(100, (t / total) * 100)}%`;
  const spans = [];
  for (const s of story.steps) {
    if (s.until <= s.at) continue;
    const last = spans.at(-1);
    if (last?.layer === s.layer) last.until = s.until; else spans.push({ layer: s.layer, at: s.at, until: s.until });
  }
  const needle = h('i', { class: 'needle' });
  const track = h('div', { class: 'track' },
    ...spans.map((s) => h('span', { class: `span l${LAYERS.indexOf(s.layer)}`, style: { left: at(s.at), width: `${((s.until - s.at) / total) * 100}%` } }, h('b', {}, words.layers[s.layer]), h('small', {}, ms(s.until - s.at)))),
    ...story.events.map((e) => h('i', { class: `tick ${e.dir} l${LAYERS.indexOf(e.layer)}`, style: { left: at(e.t), height: `${4 + Math.min(10, Math.log2(e.size))}px` }, title: `${ms(e.t)}, ${e.size} B ${words.ui[e.dir]}` })),
    needle);
  track.addEventListener('click', (e) => {
    const box = track.getBoundingClientRect();
    const t = ((e.clientX - box.left) / box.width) * total;
    const index = story.steps.findIndex((s) => s.until >= t && s.until > 0);
    onseek(index < 0 ? story.steps.length - 1 : index);
  });
  return { el: track, move: (t) => { needle.style.left = at(t); } };
}
