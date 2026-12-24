#!/usr/bin/env node
// Record the sites the web player offers. It runs in GitHub Actions, so the
// packets in traces/ crossed the real internet and anyone can check the log.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { capture } from '../src/node/capture.js';
import { encode, decode } from '../src/core/trace.js';
import { tell } from '../src/core/story.js';

const SITES = [
  'https://example.com/',
  'https://news.ycombinator.com/',
  'https://www.wikipedia.org/',
  'https://github.com/',
  'https://www.google.com/',
  'https://text.npr.org/',
  'http://info.cern.ch/', // the first website ever, still without TLS
];

const folder = new URL('../traces/', import.meta.url);
const file = (id) => new URL(`${id}.json`, folder);
mkdirSync(folder, { recursive: true });

const wanted = process.argv.slice(2);
const failed = [];
for (const url of SITES) {
  const id = new URL(url).hostname;
  if (wanted.length && !wanted.includes(id)) continue;
  try {
    const trace = await capture(url, { vantage: 'GitHub Actions', servers: ['1.1.1.1'] });
    const story = await tell(trace);
    const response = story.steps.find((s) => s.id === 'response')?.data;
    if (response?.status !== 200) throw new Error(`answered ${response?.status ?? 'nothing'}`);
    writeFileSync(file(id), `${JSON.stringify(encode(trace))}\n`);
    console.log(`${id}: ${story.total.toFixed(1)} ms, ${story.steps.length} steps`);
  } catch (e) {
    failed.push(id);
    console.error(`${id}: ${e.layer ? `${e.layer}: ` : ''}${e.message}`);
  }
}

// The list on the front page: whatever has a recording, in the order above.
const index = SITES.flatMap((url) => {
  const id = new URL(url).hostname;
  try {
    const trace = decode(JSON.parse(readFileSync(file(id), 'utf8')));
    return [{ id, url: trace.url, host: id, total: trace.marks.http[1], marks: trace.marks }];
  } catch { return []; }
});
writeFileSync(new URL('index.json', folder), `${JSON.stringify(index, null, 2)}\n`);
console.log(`${index.length} recordings in traces/index.json`);
if (!index.length) process.exit(1);
if (failed.length) console.log(`not refreshed: ${failed.join(', ')}`);
