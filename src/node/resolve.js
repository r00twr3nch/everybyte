import dgram from 'node:dgram';
import { getServers } from 'node:dns';
import { addresses, buildQuery, parseMessage, RCODES } from '../core/dns.js';

/** "127.0.0.53", "[::1]:5353" and "1.1.1.1:53" are all things getServers() may say. */
export function parseServer(/** @type {string} */ s) {
  const m = /^\[(.+)\](?::(\d+))?$/.exec(s) ?? /^([\d.]+)(?::(\d+))?$/.exec(s);
  return m ? { address: m[1], port: Number(m[2] ?? 53) } : { address: s, port: 53 };
}

function ask(server, query, timeout) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket(server.address.includes(':') ? 'udp6' : 'udp4');
    const timer = setTimeout(() => finish(reject, new Error(`no answer from ${server.address} in ${timeout} ms`)), timeout);
    const finish = (fn, value) => { clearTimeout(timer); socket.close(); fn(value); };
    socket.on('error', (e) => finish(reject, e));
    socket.on('message', (m) => { if (m[0] === query[0] && m[1] === query[1]) finish(resolve, new Uint8Array(m)); });
    socket.send(query, server.port, server.address);
  });
}

/**
 * Ask the machine's own resolvers, over UDP, with a question we wrote ourselves.
 * @param {string} host
 * @param {{ servers?: string[], timeout?: number }} [options]
 */
export async function resolve(host, { servers = getServers(), timeout = 2500 } = {}) {
  const list = servers.map(parseServer);
  /** @type {Error | null} */
  let silence = null;
  for (const server of [...list, ...list]) { // UDP loses packets now and then, so everyone gets a second chance
    for (const type of ['A', 'AAAA']) {
      const query = buildQuery(host, { type });
      let answer;
      try { answer = await ask(server, query, timeout); silence = null; } catch (e) { silence = e; break; }
      const message = parseMessage(answer);
      if (message.rcode) throw Object.assign(new Error(`${host}: ${RCODES[message.rcode] ?? `DNS error ${message.rcode}`}`), { layer: 'dns' });
      const found = addresses(message);
      if (found.length) return { server: server.address, port: server.port, query, answer, address: found[0] };
    }
    if (!silence) break;
  }
  throw Object.assign(new Error(silence ? `DNS: ${silence.message}` : `${host} has no address`), { layer: 'dns' });
}
