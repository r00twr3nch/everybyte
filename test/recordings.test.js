import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decode } from '../src/core/trace.js';
import { tell } from '../src/core/story.js';
import en from '../src/web/content/en.js';
import tr from '../src/web/content/tr.js';
import { everyByte, everyNote } from './helpers/covered.js';

const folder = new URL('../traces/', import.meta.url);
let index = [];
try { index = JSON.parse(readFileSync(new URL('index.json', folder), 'utf8')); } catch { /* nothing recorded yet */ }

for (const { id, url } of index) {
  test(`the recording of ${id} still tells its story`, async () => {
    const trace = decode(JSON.parse(readFileSync(new URL(`${id}.json`, folder), 'utf8')));
    assert.equal(trace.url, url);
    const story = await tell(trace);
    assert.equal(story.steps.at(-1).id, 'pixels');
    assert.equal(story.steps.find((s) => s.id === 'response').data.status, 200);
    everyByte(story);
    for (const words of [en, tr]) everyNote(story, words);
    for (const step of story.steps) {
      for (const words of [en, tr]) {
        const say = words.steps[step.id];
        const said = [say.title(step.data), ...say.text(step.data), ...(say.web?.(step.data) ?? [])];
        for (const line of said) assert.ok(line && !/undefined|NaN|\[object/.test(line), `${words.code} ${step.id}: ${line}`);
      }
    }
  });
}
test('recordings are listed only when they exist', { skip: !index.length && 'nothing recorded yet' }, () => { assert.ok(index.every((r) => r.host && r.total > 0)); });
