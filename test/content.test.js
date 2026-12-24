import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';

const folder = new URL('../src/web/content/', import.meta.url);
const languages = await Promise.all(readdirSync(folder).filter((f) => f !== 'format.js').map(async (f) => (await import(new URL(f, folder).href)).default));
const en = languages.find((l) => l.code === 'en');
const keys = (o, prefix = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${prefix}${k}/`) : [`${prefix}${k}`])).sort();

for (const words of languages) test(`${words.name} says everything, and leaves nothing empty`, () => {
  assert.deepEqual(keys(words), keys(en));
  for (const [k, v] of Object.entries(words.fields)) assert.ok(v.length > 3, `${words.code} ${k}`);
});
