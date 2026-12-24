import { Reader, concat, u16, u32, u8 } from './bytes.js';
import { ipv6 } from './dns.js';

/**
 * The operating system builds these headers and never shows them to programs
 * like this one. So everybyte rebuilds them from what it does know (addresses,
 * ports, sizes) and says so. Checksums are computed, not made up.
 */
export const FLAGS = { FIN: 1, SYN: 2, RST: 4, PSH: 8, ACK: 16 };

export const isV6 = (/** @type {string} */ ip) => ip.includes(':');

/** @param {string} ip */
export function ipBytes(ip) {
  if (!isV6(ip)) return Uint8Array.from(ip.split('.').map(Number));
  const [head, tail] = ip.split('%')[0].split('::');
  const groups = (/** @type {string | undefined} */ s) => (s ? s.split(':').map((g) => parseInt(g, 16)) : []);
  const [a, b] = [groups(head), groups(tail)];
  return concat(...[...a, ...Array(8 - a.length - b.length).fill(0), ...b].map(u16));
}

/** The ones' complement sum that guards IP, TCP and UDP headers (RFC 1071). */
export function checksum(/** @type {Uint8Array} */ b) {
  let sum = 0;
  for (let i = 0; i < b.length; i += 2) sum += (b[i] << 8) | (b[i + 1] ?? 0);
  while (sum > 0xffff) sum = (sum & 0xffff) + (sum >>> 16);
  return ~sum & 0xffff;
}

function wrap(src, dst, protocol, body, checksumAt) {
  const [s, d] = [ipBytes(src), ipBytes(dst)];
  const v6 = s.length === 16;
  const pseudo = v6 ? concat(s, d, u32(body.length), [0, 0, 0, protocol]) : concat(s, d, [0, protocol], u16(body.length));
  const segment = body.slice();
  segment.set(u16(checksum(concat(pseudo, body)) || (protocol === 17 ? 0xffff : 0)), checksumAt);
  if (v6) return concat([0x60, 0, 0, 0], u16(segment.length), [protocol, 64], s, d, segment);
  const header = concat([0x45, 0], u16(20 + segment.length), u16(0), u16(0x4000), [64, protocol], u16(0), s, d);
  header.set(u16(checksum(header)), 10);
  return concat(header, segment);
}

/** @typedef {{ address: string, port: number }} End */

/** @param {{ from: End, to: End, seq: number, ack?: number, flags: number, payload?: Uint8Array, syn?: boolean }} segment */
export function buildTcp({ from, to, seq, ack = 0, flags, payload = new Uint8Array(0) }) {
  const options = flags & FLAGS.SYN ? concat([2, 4], u16(isV6(from.address) ? 1440 : 1460), [4, 2], [1, 3, 3, 7], [0, 0]) : new Uint8Array(0);
  const header = concat(u16(from.port), u16(to.port), u32(seq), u32(ack), [((20 + options.length) / 4) << 4, flags], u16(64240), u16(0), u16(0), options);
  return wrap(from.address, to.address, 6, concat(header, payload), 16);
}

/** @param {{ from: End, to: End, payload: Uint8Array }} datagram */
export const buildUdp = ({ from, to, payload }) => wrap(from.address, to.address, 17, concat(u16(from.port), u16(to.port), u16(8 + payload.length), u16(0), payload), 6);

/** @param {Uint8Array} bytes */
export function parsePacket(bytes) {
  const r = new Reader(bytes);
  const out = { version: bytes[0] >> 4, source: '', destination: '', protocol: 0, flags: /** @type {string[]} */ ([]), seq: 0, ack: 0, sport: 0, dport: 0, payload: /** @type {Uint8Array} */ (new Uint8Array(0)) };
  const dots = (b) => b.join('.');
  r.group('ip.header', out.version === 6 ? 'IPv6 header' : 'IPv4 header', () => {
    if (out.version === 6) {
      r.take(4, 'ip.version', 'Version, traffic class, flow', '6');
      r.u16('ip.length', 'Payload length', (v) => `${v} bytes`);
      out.protocol = r.u8('ip.protocol', 'Next header', (v) => (v === 6 ? '6, TCP' : v === 17 ? '17, UDP' : String(v)));
      r.u8('ip.ttl', 'Hop limit', (v) => `${v} routers`);
      out.source = ipv6(r.take(16, 'ip.source', 'From', ipv6));
      out.destination = ipv6(r.take(16, 'ip.destination', 'To', ipv6));
    } else {
      r.u8('ip.version', 'Version and header size', (v) => `${v >> 4}, ${(v & 15) * 4} bytes`);
      r.u8('ip.tos', 'Service class', () => 'ordinary');
      r.u16('ip.length', 'Total length', (v) => `${v} bytes`);
      r.u16('ip.id', 'Identification');
      r.u16('ip.fragment', 'Fragmenting', (v) => (v & 0x4000 ? 'not allowed' : 'allowed'));
      r.u8('ip.ttl', 'Time to live', (v) => `${v} routers`);
      out.protocol = r.u8('ip.protocol', 'Protocol', (v) => (v === 6 ? '6, TCP' : v === 17 ? '17, UDP' : String(v)));
      r.u16('ip.checksum', 'Header checksum', (v) => `0x${v.toString(16).padStart(4, '0')}`);
      out.source = dots(r.take(4, 'ip.source', 'From', dots));
      out.destination = dots(r.take(4, 'ip.destination', 'To', dots));
    }
  });
  if (out.protocol === 6) r.group('tcp.header', 'TCP header', () => {
    out.sport = r.u16('tcp.sport', 'From port');
    out.dport = r.u16('tcp.dport', 'To port');
    out.seq = r.u32('tcp.seq', 'Sequence number');
    out.ack = r.u32('tcp.ack', 'Acknowledges up to', (v) => (v ? String(v) : 'nothing yet'));
    const size = (r.u8('tcp.offset', 'Header size', (v) => `${(v >> 4) * 4} bytes`) >> 4) * 4;
    const bits = r.u8('tcp.flags', 'Flags', (v) => Object.keys(FLAGS).filter((f) => v & FLAGS[f]).join(', '));
    out.flags = Object.keys(FLAGS).filter((f) => bits & FLAGS[f]);
    r.u16('tcp.window', 'Window', (v) => `${v} bytes before I need a pause`);
    r.u16('tcp.checksum', 'Checksum', (v) => `0x${v.toString(16).padStart(4, '0')}`);
    r.u16('tcp.urgent', 'Urgent pointer', () => 'unused');
    if (size > 20) r.group('tcp.options', 'Options', () => {
      const end = r.at + size - 20;
      while (r.at < end) {
        const kind = r.bytes[r.at];
        if (kind < 2) { r.take(1, 'tcp.pad', 'Padding', ''); continue; }
        const names = { 2: ['tcp.mss', 'Largest segment', (b) => `${(b[2] << 8) | b[3]} bytes`], 3: ['tcp.scale', 'Window scale', (b) => `× ${2 ** b[2]}`], 4: ['tcp.sack', 'Selective acks', () => 'yes please'] };
        const [key, name, show] = names[kind] ?? ['tcp.option', `Option ${kind}`, () => ''];
        r.take(r.bytes[r.at + 1], key, name, show);
      }
    });
  });
  else if (out.protocol === 17) r.group('udp.header', 'UDP header', () => {
    out.sport = r.u16('tcp.sport', 'From port'); out.dport = r.u16('tcp.dport', 'To port');
    r.u16('ip.length', 'Length', (v) => `${v} bytes`); r.u16('tcp.checksum', 'Checksum', (v) => `0x${v.toString(16).padStart(4, '0')}`);
  });
  if (r.left) out.payload = r.take(r.left, 'ip.payload', 'Payload', (b) => `${b.length} bytes`);
  return { ...out, fields: r.fields };
}
