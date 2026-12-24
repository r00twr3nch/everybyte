#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { capture } from '../src/node/capture.js';
import { render } from '../src/node/terminal.js';
import { serve } from '../src/node/serve.js';
import { decode, encode, keylog } from '../src/core/trace.js';
import { toPcapng } from '../src/core/pcapng.js';
import { tell } from '../src/core/story.js';
import en from '../src/web/content/en.js';
import tr from '../src/web/content/tr.js';

const HELP = `
  everybyte <address>        load a page and tell what happened, byte by byte
  everybyte replay <file>    tell the story of a recorded trace
  everybyte serve            open the player with the recordings that ship with it

  --open              step through it in your browser
  --bytes             print the bytes too
  --json <file>       save the trace
  --pcap <file>       save a capture that Wireshark opens already decrypted
  --keylog <file>     save the session keys (SSLKEYLOGFILE format)
  --lang en|tr        language of the story
  --dns <server>      ask this resolver instead of the system's
  --vantage <words>   where this is being recorded from, stored in the trace
  --insecure          carry on when the certificate is not trusted
  --port <n>          port for the player
  -v, --version
  -h, --help

  everybyte example.com
  everybyte news.ycombinator.com --open
  everybyte https://expired.badssl.com
`;

const options = /** @type {const} */ ({
  open: { type: 'boolean' }, bytes: { type: 'boolean' }, json: { type: 'string' }, pcap: { type: 'string' }, keylog: { type: 'string' }, lang: { type: 'string' },
  dns: { type: 'string' }, vantage: { type: 'string' }, insecure: { type: 'boolean' }, port: { type: 'string' }, version: { type: 'boolean', short: 'v' }, help: { type: 'boolean', short: 'h' },
});

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

async function main() {
  let parsed;
  try { parsed = parseArgs({ allowPositionals: true, options }); } catch (e) { console.error(`\n  ${e.message}\n${HELP}`); return 2; }
  const [first, second] = parsed.positionals;
  /** @type {Record<string, any>} */ const flags = parsed.values;
  if (flags.version) { console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version); return 0; }
  if (flags.help || !first) { console.log(HELP); return first || flags.help ? 0 : 2; }

  const lang = flags.lang ?? (/^tr/i.test(process.env.LC_ALL ?? process.env.LANG ?? '') ? 'tr' : 'en');
  const words = { en, tr }[lang];
  if (!words) { console.error(`\n  No "${lang}" yet, only en and tr. Translations are welcome: src/web/content\n`); return 2; }
  const player = async (trace) => {
    const { url } = await serve({ trace, port: Number(flags.port ?? 0) });
    const address = `${url}#/${trace ? 'local' : ''}`;
    console.log(`\n  ${address}\n  Press Ctrl+C to stop\n`);
    openBrowser(address);
    return null;
  };
  if (first === 'serve') return player();

  let trace, failure;
  if (first === 'replay') trace = decode(JSON.parse(readFileSync(second, 'utf8')));
  else {
    try {
      trace = await capture(first, { insecure: flags.insecure, servers: flags.dns ? [flags.dns] : undefined, vantage: flags.vantage });
    } catch (e) {
      if (!e.trace) { console.error(`\n  ${e.message}\n`); return 1; }
      failure = { layer: e.layer, message: e.message };
      trace = e.trace;
    }
  }

  const story = await tell({ ...trace, failure });
  console.log(render(story, words, { color: process.stdout.isTTY ? !process.env.NO_COLOR : !!process.env.FORCE_COLOR, width: process.stdout.columns ?? 80, showBytes: flags.bytes }));
  if (failure) {
    const innocent = failure.layer !== 'dns' && trace.dns;
    console.log(innocent ? (lang === 'tr' ? '  Bu sefer suçlu DNS değil.\n' : '  It wasn’t DNS.\n') : failure.layer === 'dns' ? (lang === 'tr' ? '  Suçlu DNS. Her zaman DNS.\n' : '  It was DNS. It’s always DNS.\n') : '');
    return 1;
  }
  if (flags.json) writeFileSync(flags.json, JSON.stringify(encode(trace)));
  if (flags.pcap) writeFileSync(flags.pcap, toPcapng(trace));
  if (flags.keylog) writeFileSync(flags.keylog, keylog(trace));
  if (flags.open) return player(encode(trace));
  return 0;
}

const code = await main();
if (code !== null) process.exitCode = code;
