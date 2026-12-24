import test from 'node:test';
import assert from 'node:assert/strict';
import en from '../src/web/content/en.js';
import tr from '../src/web/content/tr.js';

const keys = (o, prefix = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' && !prefix.startsWith('fields') ? keys(v, `${prefix}${k}/`) : [`${prefix}${k}`])).sort();

test('every language says everything', () => {
  assert.deepEqual(keys(tr), keys(en));
});

test('nothing is left empty', () => {
  for (const words of [en, tr]) for (const [k, v] of Object.entries(words.fields)) assert.ok(v.length > 3, `${words.code} ${k}`);
});
