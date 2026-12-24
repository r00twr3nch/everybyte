#!/usr/bin/env node
// Load a few dozen well-known front pages, once each, and see what the real
// internet does to the client. It runs in GitHub Actions and records nothing.
// A page that cannot be loaded is fine, as long as the sentence about it is.
import { layout } from '../src/core/layout.js';
import { tell } from '../src/core/story.js';
import { CaptureError, capture } from '../src/node/capture.js';
import { render } from '../src/node/terminal.js';
import { everyByte } from '../test/helpers/covered.js';
import en from '../src/web/content/en.js';
import tr from '../src/web/content/tr.js';

const SITES = `
  www.apple.com www.microsoft.com www.amazon.com www.youtube.com www.reddit.com x.com www.linkedin.com www.netflix.com
  stackoverflow.com www.cloudflare.com www.fastly.com vercel.com www.npmjs.com nodejs.org www.python.org www.rust-lang.org go.dev
  developer.mozilla.org lobste.rs danluu.com sqlite.org curl.se www.kernel.org www.debian.org archlinux.org letsencrypt.org tls13.xargs.org
  www.bbc.co.uk www.nytimes.com edition.cnn.com www.nasa.gov europa.eu www.gov.uk www.baidu.com yandex.com münchen.de
  www.turkiye.gov.tr www.trendyol.com www.hepsiburada.com eksisozluk.com www.itu.edu.tr
  http://example.com http://neverssl.com expired.badssl.com wrong.host.badssl.com this-name-does-not-exist.example
`.trim().split(/\s+/);

const measure = (text, font) => text.length * parseFloat(/([\d.]+)px/.exec(font)?.[1] ?? '16') / 2;
const walk = (fields) => fields.flatMap((f) => [f, ...walk(f.children ?? [])]);

async function visit(site) {
  let trace;
  try {
    trace = await capture(site, { vantage: 'GitHub Actions', servers: ['1.1.1.1', '8.8.8.8'], maxBody: 262144 });
  } catch (e) {
    const ours = !(e instanceof CaptureError) || [TypeError, RangeError, ReferenceError, SyntaxError].some((T) => e.cause instanceof T);
    return ours ? { verdict: 'BUG', says: (e.cause ?? e).stack } : { verdict: 'ended', says: `${e.layer}: ${e.message}` };
  }
  try {
    const story = await tell(trace);
    everyByte(story);
    layout(/** @type {any} */ (story).root, { width: 900, height: 600, measure });
    const wrong = new Set();
    for (const words of [en, tr]) {
      for (const line of render(story, words, { color: false, showBytes: true }).split('\n')) if (/undefined|NaN|\[object/.test(line)) wrong.add(line.trim());
      for (const step of story.steps) for (const p of step.packets) for (const f of walk(p.fields)) if (!words.fields[f.key]) wrong.add(`${words.code} has no words for ${f.key}`);
    }
    const of = (id) => story.steps.find((s) => s.id === id)?.data;
    const { status, location, server } = of('response') ?? {}, { group, suite } = of('agree') ?? {}, cert = of('certificate');
    const facts = [status, location && `to ${location}`, group, suite, cert && `${cert.path.length} in the chain`, of('unpack')?.encoding, server, `${story.steps.length} steps`, `${Math.round(story.total)} ms`];
    return { verdict: wrong.size ? 'ODD' : 'ok', says: [facts.filter(Boolean).join(', '), ...wrong].join('\n    ') };
  } catch (e) { return { verdict: 'BUG', says: e.stack }; }
}

const count = {};
const queue = [...SITES];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let site = queue.shift(); site; site = queue.shift()) {
    const { verdict, says } = await visit(site);
    count[verdict] = (count[verdict] ?? 0) + 1;
    console.log(`${verdict.padEnd(6)}${site}\n    ${says}`);
  }
}));
console.log(Object.entries(count).map(([k, n]) => `${n} ${k}`).join(', '));
if (count.BUG || count.ODD) process.exitCode = 1;
