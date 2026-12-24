import { fromBase64, hex, toBase64 } from './bytes.js';

/**
 * A trace is one page load, written down: the raw bytes, when they moved, and
 * the throwaway keys needed to read them. No parsed values are stored, so
 * whoever opens a trace has to do the parsing again, from the bytes.
 *
 * @typedef {{ dir: 'out' | 'in', t: number, bytes: Uint8Array }} Chunk
 * @typedef {object} Trace
 * @property {string} [typed]  What went into the address bar, before the browser completed it.
 * @property {string} url
 * @property {string} capturedAt
 * @property {string} vantage  Where it was recorded from, in words.
 * @property {{ server: string, port: number, query: Uint8Array, answer: Uint8Array, transport?: 'udp' | 'https' } | null} dns
 * @property {{ local: import('./ip.js').End, remote: import('./ip.js').End }} tcp
 * @property {{ suite: number, group: string, alpn: string | null, records: Chunk[], secrets: Record<string, Uint8Array>, trust: Trust } | null} tls
 * @property {{ chunks: Chunk[] } | null} plain  Only for http://, where there is nothing to decrypt.
 * @property {boolean} truncated  True when recording stopped before the whole body arrived.
 * @property {Record<'dns' | 'tcp' | 'tls' | 'http', [number, number] | null> & { firstByte: number }} marks  Milliseconds since Enter.
 *
 * @typedef {{ ok: boolean, problems: string[], path: string[], root: { name: string, der: Uint8Array } | null }} Trust
 */

const VERSION = 1;
const map = (value, fn) => {
  const f = fn(value);
  if (f !== undefined) return f;
  if (Array.isArray(value)) return value.map((v) => map(v, fn));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, map(v, fn)]));
  return value;
};

/** @param {Trace} trace */
export const encode = (trace) => ({ everybyte: VERSION, ...map(trace, (v) => (v instanceof Uint8Array ? `b64:${toBase64(v)}` : undefined)) });

/** @returns {Trace} */
export function decode(json) {
  if (json?.everybyte !== VERSION) throw new TypeError('this is not an everybyte trace, or it was made by a newer version');
  const { everybyte, ...rest } = json;
  return map(rest, (v) => (typeof v === 'string' && v.startsWith('b64:') ? fromBase64(v.slice(4)) : undefined));
}

/** The session keys in the format Wireshark, curl and Chrome all agree on (SSLKEYLOGFILE). @param {Trace} trace */
export function keylog(trace) {
  if (!trace.tls) return '';
  const { secrets: s } = trace.tls;
  const id = hex(s.clientRandom);
  return [
    ['CLIENT_HANDSHAKE_TRAFFIC_SECRET', s.clientHandshake], ['SERVER_HANDSHAKE_TRAFFIC_SECRET', s.serverHandshake],
    ['CLIENT_TRAFFIC_SECRET_0', s.clientApplication], ['SERVER_TRAFFIC_SECRET_0', s.serverApplication],
  ].map(([label, secret]) => `${label} ${id} ${hex(/** @type {Uint8Array} */ (secret))}\n`).join('');
}
