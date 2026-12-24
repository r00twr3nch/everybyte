import assert from 'node:assert/strict';
import { leaves } from '../../src/core/bytes.js';
import { explain } from '../../src/web/content/format.js';

/** Walk a list of fields and fail on any byte that belongs to nobody, or to two. */
export function covered(fields, from, to, where) {
  let at = from;
  for (const f of fields) {
    assert.equal(f.start, at, `${where}: nobody explains the bytes before ${f.name}`);
    if (f.children?.length) covered(f.children, f.start, f.end, `${where}, ${f.name}`);
    at = f.end;
  }
  assert.equal(at, to, `${where}: nobody explains the last bytes`);
}

/** The promise in the name of this project, checked for a whole story. */
export function everyByte(story) {
  for (const step of story.steps) for (const p of step.packets) {
    covered(p.fields, 0, p.bytes.length, `${step.id}, ${p.label}`);
    if (p.wire) covered(p.wire.fields, 0, p.wire.bytes.length, `${step.id}, ${p.label} on the wire`);
  }
}

/** The other half of the promise: whatever you point at, there is a sentence about it. */
export function everyNote(story, words) {
  for (const step of story.steps) for (const p of step.packets) for (const view of [p, p.wire]) for (const f of leaves(view?.fields ?? [])) {
    assert.ok(f.end === f.start || explain(words, f.key), `${words.code} has nothing to say about ${f.key}, ${f.name}`);
  }
}
