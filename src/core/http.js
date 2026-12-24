import { Reader, concat, text, utf8 } from './bytes.js';

export const AGENT = 'everybyte/0.1';

/** @param {{ host: string, path: string, port?: number, secure?: boolean }} target */
export const buildRequest = ({ host, path, port, secure }) => utf8([
  `GET ${path || '/'} HTTP/1.1`,
  `Host: ${host}${port && port !== (secure ? 443 : 80) ? `:${port}` : ''}`,
  `User-Agent: ${AGENT}`,
  'Accept: text/html,*/*;q=0.5',
  'Accept-Encoding: gzip',
  'Connection: close',
  '', '',
].join('\r\n'));

const crlf = (/** @type {Uint8Array} */ b, from = 0) => { for (let i = from; i + 1 < b.length; i++) if (b[i] === 13 && b[i + 1] === 10) return i; return -1; };

/**
 * Read a request or response head. Returns null while the blank line is still on its way.
 * @param {Uint8Array} bytes
 */
export function parseHead(bytes) {
  const r = new Reader(bytes);
  const lineEnd = crlf(bytes);
  if (lineEnd < 0) return null;
  const first = text(bytes.subarray(0, lineEnd));
  const response = first.startsWith('HTTP/');
  const [a, b] = first.split(' ');
  const word = (n, key, name) => { if (n > 0) r.take(n, key, name, text); };
  const space = () => { if (r.at < lineEnd) r.take(1, 'http.space', 'Space', 'separator'); };
  if (response) {
    word(a.length, 'http.version', 'Version'); space();
    word(b.length, 'http.status', 'Status'); space();
    word(lineEnd - r.at, 'http.reason', 'Reason');
  } else {
    word(a.length, 'http.method', 'Method'); space();
    word(b.length, 'http.path', 'Path'); space();
    word(lineEnd - r.at, 'http.version', 'Version');
  }
  r.take(2, 'http.crlf', 'End of line', 'CR LF');
  /** @type {[string, string][]} */
  const headers = [];
  for (;;) {
    const end = crlf(bytes, r.at);
    if (end < 0) return null;
    if (end === r.at) { r.take(2, 'http.blank', 'Blank line', 'end of headers'); break; }
    const line = text(bytes.subarray(r.at, end));
    const colon = line.indexOf(':');
    const [name, value] = [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    headers.push([name, value]);
    r.take(end + 2 - r.at, `http.header.${name.toLowerCase()}`, name, value);
  }
  const get = (/** @type {string} */ name) => headers.find(([n]) => n.toLowerCase() === name)?.[1] ?? null;
  return { response, first, method: response ? null : a, path: response ? null : b, status: response ? Number(b) : null, reason: response ? first.split(' ').slice(2).join(' ') : null, headers, get, size: r.at, fields: r.fields };
}
/** @typedef {NonNullable<ReturnType<typeof parseHead>>} Head */

/**
 * Unwrap the body as far as it has arrived.
 * @param {Head} head @param {Uint8Array} raw everything after the head
 */
export function readBody(head, raw, closed = false) {
  if (head.status === 204 || head.status === 304) return { framing: 'none', done: true, body: new Uint8Array(0) };
  if (/chunked/i.test(head.get('transfer-encoding') ?? '')) {
    const parts = [];
    for (let at = 0; ;) {
      const end = crlf(raw, at);
      if (end < 0) return { framing: 'chunked', done: closed, body: concat(...parts), chunks: parts.length };
      const size = parseInt(text(raw.subarray(at, end)), 16);
      if (Number.isNaN(size)) throw new Error('the server sent a chunk without a size');
      if (size === 0) return { framing: 'chunked', done: true, body: concat(...parts), chunks: parts.length };
      parts.push(raw.subarray(end + 2, Math.min(raw.length, end + 2 + size)));
      if (end + 2 + size + 2 > raw.length) return { framing: 'chunked', done: closed, body: concat(...parts), chunks: parts.length };
      at = end + 2 + size + 2;
    }
  }
  const length = head.get('content-length');
  if (length !== null) return { framing: 'length', done: raw.length >= Number(length), body: raw.subarray(0, Number(length)) };
  return { framing: 'close', done: closed, body: raw };
}

/** Undo gzip, keeping whatever came out if the stream was cut short. @param {Uint8Array} body */
export async function inflate(body, encoding) {
  if (!body.length || !/gzip|deflate/i.test(encoding ?? '')) return { bytes: body, complete: true };
  const stream = new DecompressionStream(/gzip/i.test(encoding) ? 'gzip' : 'deflate');
  const writer = stream.writable.getWriter();
  writer.write(/** @type {any} */ (body.slice())).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const parts = [];
  try {
    for (;;) { const { value, done } = await reader.read(); if (done) return { bytes: concat(...parts), complete: true }; parts.push(value); }
  } catch { return { bytes: concat(...parts), complete: false }; }
}
