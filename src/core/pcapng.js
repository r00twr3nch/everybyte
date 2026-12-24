import { concat, utf8 } from './bytes.js';
import { FLAGS, buildTcp, buildUdp } from './ip.js';
import { keylog } from './trace.js';

/** Little-endian, unlike everything on the wire. */
const le16 = (n) => [n & 255, (n >>> 8) & 255];
const le32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const pad = (b) => concat(b, new Uint8Array((4 - (b.length % 4)) % 4));
const block = (type, ...body) => { const b = pad(concat(...body)); return concat(le32(type), le32(b.length + 12), b, le32(b.length + 12)); };

/**
 * Turn a trace into a capture file. The session keys travel inside it, so
 * Wireshark opens it already decrypted. Payloads and timing are recorded, the
 * IP and TCP headers around them are rebuilt.
 * @param {import('./trace.js').Trace} trace
 */
export function toPcapng(trace) {
  const start = Date.parse(trace.capturedAt);
  const packet = (t, bytes) => {
    const us = BigInt(Math.round((start + t) * 1000));
    return block(6, le32(0), le32(Number(us >> 32n)), le32(Number(us & 0xffffffffn)), le32(bytes.length), le32(bytes.length), bytes);
  };
  const { local, remote } = trace.tcp;
  const out = [block(0x0a0d0d0a, le32(0x1a2b3c4d), le16(1), le16(0), le32(-1), le32(-1)), block(1, le16(101), le16(0), le32(0))];
  const keys = utf8(keylog(trace));
  if (keys.length) out.push(block(10, le32(0x544c534b), le32(keys.length), keys));

  if (trace.dns && trace.marks.dns) {
    const [a, b] = [{ address: local.address, port: 50000 }, { address: trace.dns.server, port: trace.dns.port }];
    if (a.address.includes(':') === b.address.includes(':')) out.push(packet(trace.marks.dns[0], buildUdp({ from: a, to: b, payload: trace.dns.query })), packet(trace.marks.dns[1], buildUdp({ from: b, to: a, payload: trace.dns.answer })));
  }
  const seq = { out: 1000, in: 5000 };
  const send = (t, dir, flags, /** @type {Uint8Array} */ payload = new Uint8Array(0)) => {
    const other = dir === 'out' ? 'in' : 'out';
    out.push(packet(t, buildTcp({ from: dir === 'out' ? local : remote, to: dir === 'out' ? remote : local, seq: seq[dir], ack: flags & FLAGS.ACK ? seq[other] : 0, flags, payload })));
    seq[dir] += payload.length + (flags & (FLAGS.SYN | FLAGS.FIN) ? 1 : 0);
  };
  const [syn, established] = trace.marks.tcp;
  send(syn, 'out', FLAGS.SYN);
  send(established, 'in', FLAGS.SYN | FLAGS.ACK);
  send(established, 'out', FLAGS.ACK);
  for (const c of trace.tls?.records ?? trace.plain?.chunks ?? []) {
    for (let at = 0; at < c.bytes.length; at += 1400) send(c.t, c.dir, FLAGS.ACK | FLAGS.PSH, c.bytes.subarray(at, at + 1400));
  }
  send(trace.marks.http?.[1] ?? established, 'out', FLAGS.FIN | FLAGS.ACK);
  return concat(...out);
}
