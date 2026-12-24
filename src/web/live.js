import { buildQuery, addresses, parseMessage } from '../core/dns.js';
import { normalize } from '../core/url.js';

/**
 * For sites without a recording, a web page can still do one step for real:
 * DNS over HTTPS takes the same bytes a UDP resolver would (RFC 8484).
 * @param {string} input
 */
export async function lookup(input) {
  const url = normalize(input);
  const started = performance.now();
  for (const type of ['A', 'AAAA']) {
    const query = buildQuery(url.hostname, { type, id: 0 });
    const at = performance.now() - started;
    const param = btoa(String.fromCharCode(...query)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const res = await fetch(`https://cloudflare-dns.com/dns-query?dns=${param}`, { headers: { accept: 'application/dns-message' } });
    if (!res.ok) throw new Error(`the resolver answered ${res.status}`);
    const answer = new Uint8Array(await res.arrayBuffer());
    const message = parseMessage(answer);
    if (!addresses(message).length && type === 'A' && !message.rcode) continue;
    return {
      typed: input, url: url.href, capturedAt: new Date().toISOString(), vantage: 'this tab', plain: null, tls: null, tcp: null, truncated: false,
      dns: { server: '1.1.1.1', port: 443, query, answer, transport: /** @type {const} */ ('https') },
      marks: { dns: /** @type {[number, number]} */ ([at, performance.now() - started]), tcp: null, tls: null, http: null, firstByte: 0 },
      failure: addresses(message).length ? { layer: 'browser', message: '' } : { layer: 'dns', message: `${url.hostname} does not exist, or has no address.` },
    };
  }
}
