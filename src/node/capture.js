import net from 'node:net';
import { concat, text } from '../core/bytes.js';
import { TlsError, connect } from '../core/client.js';
import { buildRequest, parseHead, readBody } from '../core/http.js';
import { dissect } from '../core/url.js';
import { recordStream } from './socket.js';
import { resolve } from './resolve.js';
import { judge } from './trust.js';

/** @typedef {'dns' | 'tcp' | 'tls' | 'http'} Layer */

export class CaptureError extends Error {
  /** @param {Layer} layer @param {Partial<import('../core/trace.js').Trace>} trace @param {unknown} [cause] */
  constructor(message, layer, trace, cause) { super(message, { cause }); this.name = 'CaptureError'; this.layer = layer; this.trace = trace; }
}

/** What the operating system means when a connection fails. */
const PLAIN = {
  ECONNREFUSED: (port) => `The machine answered, but nothing on it is listening on port ${port}.`,
  ECONNRESET: () => 'The server dropped the connection in the middle.',
  ETIMEDOUT: () => 'Nobody answered. The packets went out and nothing came back.',
  EHOSTUNREACH: () => 'There is no route from here to that address.',
  ENETUNREACH: () => 'This network has no route to that address.',
};

/**
 * Load a page for real and write down every byte.
 * @param {string} input
 * @param {{ insecure?: boolean, maxBody?: number, timeout?: number, vantage?: string, servers?: string[], extraRoots?: Uint8Array[] }} [options]
 * @returns {Promise<import('../core/trace.js').Trace>}
 */
export async function capture(input, { insecure = false, maxBody = 65536, timeout = 10000, vantage = 'your own machine', servers, extraRoots } = {}) {
  const { href, host, port, secure, path } = dissect(input);
  const literal = net.isIP(host.replace(/^\[|\]$/g, ''));
  const capturedAt = new Date().toISOString();
  const started = performance.now();
  const now = () => Math.round((performance.now() - started) * 1000) / 1000;
  /** @type {any} */
  const trace = { typed: input.trim(), url: href, capturedAt, vantage, dns: null, tcp: null, tls: null, plain: null, truncated: false, marks: { dns: null, tcp: null, tls: null, http: null, firstByte: 0 } };
  /** @type {Layer} */
  let layer = 'dns';
  let socket;
  const deadline = setTimeout(() => socket?.destroy(new Error(`nothing for ${timeout / 1000} seconds, giving up`)), timeout);
  try {
    let address = literal ? host.replace(/^\[|\]$/g, '') : host === 'localhost' ? '127.0.0.1' : null;
    if (!address) {
      const from = now();
      const { address: found, ...dns } = await resolve(host, { servers });
      trace.dns = dns;
      trace.marks.dns = [from, now()];
      address = found;
    }

    layer = 'tcp';
    const dial = now();
    socket = net.connect({ host: address, port });
    socket.setNoDelay(true);
    await new Promise((ok, fail) => { socket.once('connect', ok); socket.once('error', fail); });
    trace.marks.tcp = [dial, now()];
    trace.tcp = { local: { address: socket.localAddress, port: socket.localPort }, remote: { address: socket.remoteAddress, port: socket.remotePort } };

    /** @type {(b: Uint8Array) => any} */ let write;
    /** @type {() => Promise<Uint8Array | null>} */ let read;
    if (secure) {
      layer = 'tls';
      const from = now();
      const session = await connect({ host, now, ...recordStream(socket) });
      trace.marks.tls = [from, now()];
      const trust = judge(session.certificates, host, { extraRoots });
      trace.tls = { suite: session.suite.id, group: session.group, alpn: session.alpn, records: session.records, secrets: session.secrets, trust };
      if (!trust.ok && !insecure) throw new TlsError(trust.problems[0]);
      ({ write, read } = session);
    } else {
      const chunks = [];
      trace.plain = { chunks };
      const queue = [];
      let ended = false, wake = () => {};
      socket.on('data', (d) => { queue.push(new Uint8Array(d)); wake(); });
      socket.on('close', () => { ended = true; wake(); });
      write = (b) => { chunks.push({ dir: 'out', t: now(), bytes: b }); socket.write(b); };
      read = async () => {
        while (!queue.length && !ended) await new Promise((r) => { wake = () => r(undefined); });
        const bytes = queue.shift() ?? null;
        if (bytes) chunks.push({ dir: 'in', t: now(), bytes });
        return bytes;
      };
    }

    layer = 'http';
    const asked = now();
    await write(buildRequest({ host, path, port, secure }));
    let data = new Uint8Array(0);
    let head = null;
    for (;;) {
      let part;
      try { part = await read(); } catch (e) { if (head && !e.alert) part = null; else throw e; }
      if (part) { trace.marks.firstByte ||= now(); data = concat(data, part); }
      if (data.length >= 5 && text(data.subarray(0, 5)) !== 'HTTP/') throw new Error('something answered on this port, but it does not speak HTTP');
      head ??= parseHead(data);
      if (!head) { if (!part) throw new Error('the server hung up before finishing its headers'); continue; }
      const body = readBody(head, data.subarray(head.size), !part);
      if (body.done || !part) break;
      if (data.length > maxBody) { trace.truncated = true; break; }
    }
    trace.marks.http = [asked, now()];
    return trace;
  } catch (e) {
    throw new CaptureError(PLAIN[e.code]?.(port) ?? e.message, e.layer ?? layer, trace, e);
  } finally {
    clearTimeout(deadline);
    socket?.destroy();
  }
}
