import { Reader, concat, u16, u8, utf8, text } from './bytes.js';

/** RFC 1035, plus the EDNS(0) record from RFC 6891 that every modern resolver sends. */
export const TYPES = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 15: 'MX', 16: 'TXT', 28: 'AAAA', 41: 'OPT', 65: 'HTTPS', 46: 'RRSIG' };
const CODES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, Number(k)]));
export const RCODES = ['no error', 'format error', 'server failure', 'name does not exist', 'not implemented', 'refused'];

/** @param {string} name */
export function encodeName(name) {
  const labels = name.replace(/\.$/, '').split('.').filter(Boolean).map(utf8);
  for (const l of labels) if (l.length > 63) throw new RangeError(`DNS labels stop at 63 bytes, this one has ${l.length}`);
  return concat(...labels.flatMap((l) => [u8(l.length), l]), [0]);
}

/**
 * @param {string} name
 * @param {{ type?: string, id?: number }} [options]
 */
export function buildQuery(name, { type = 'A', id = crypto.getRandomValues(new Uint16Array(1))[0] } = {}) {
  return concat(
    u16(id),
    u16(0x0100), // a standard query, recursion desired
    u16(1), u16(0), u16(0), u16(1),
    encodeName(name), u16(CODES[type]), u16(1),
    [0], u16(41), u16(1232), [0, 0, 0, 0], u16(0), // EDNS(0): "you may answer with up to 1232 bytes"
  );
}

/** Follows compression pointers, and refuses to follow them in circles. */
function readName(/** @type {Uint8Array} */ b, at) {
  const labels = [];
  let end = -1;
  for (let hops = 0; ;) {
    const len = b[at];
    if (len === undefined) throw new RangeError('truncated name');
    if ((len & 0xc0) === 0xc0) {
      if (++hops > 32) throw new RangeError('compression pointers loop');
      if (end < 0) end = at + 2;
      at = ((len & 0x3f) << 8) | b[at + 1];
    } else if (len === 0) {
      if (end < 0) end = at + 1;
      return { name: labels.join('.') || '.', end };
    } else {
      if (at + 1 + len > b.length) throw new RangeError('truncated name');
      labels.push(text(b.subarray(at + 1, at + 1 + len)));
      at += 1 + len;
    }
  }
}

function takeName(/** @type {Reader} */ r, key, label) {
  const start = r.at;
  const { name, end } = readName(r.bytes, start);
  const pointer = (r.bytes[start] & 0xc0) === 0xc0;
  r.take(end - start, key, label, pointer ? `${name} (same as byte ${((r.bytes[start] & 0x3f) << 8) | r.bytes[start + 1]})` : name);
  return name;
}

/** RFC 5952: lowercase, no leading zeros, and "::" for the longest run of zero groups. */
export function ipv6(/** @type {Uint8Array} */ b) {
  const groups = Array.from({ length: 8 }, (_, i) => (b[i * 2] << 8) | b[i * 2 + 1]);
  let best = { at: -1, length: 1 };
  for (let i = 0; i < 8; i++) {
    let length = 0;
    while (groups[i + length] === 0) length++;
    if (length > best.length) best = { at: i, length };
  }
  const show = (/** @type {number[]} */ g) => g.map((v) => v.toString(16)).join(':');
  if (best.at < 0) return show(groups);
  return `${show(groups.slice(0, best.at))}::${show(groups.slice(best.at + best.length))}`;
}

/** @param {Uint8Array} bytes */
export function parseMessage(bytes) {
  const r = new Reader(bytes);
  const id = r.u16('dns.id', 'Transaction ID', (v) => `0x${v.toString(16).padStart(4, '0')}`);
  const flags = r.u16('dns.flags', 'Flags', (v) => {
    const words = [v & 0x8000 ? 'answer' : 'question'];
    if (v & 0x0400) words.push('authoritative');
    if (v & 0x0200) words.push('truncated');
    if (v & 0x0100) words.push('recursion wanted');
    if (v & 0x0080) words.push('recursion available');
    if (v & 0x8000) words.push(RCODES[v & 15] ?? `code ${v & 15}`);
    return words.join(', ');
  });
  const counts = {
    questions: r.u16('dns.count', 'Questions'),
    answers: r.u16('dns.count', 'Answers'),
    authority: r.u16('dns.count', 'Authority records'),
    additional: r.u16('dns.count', 'Additional records'),
  };

  const questions = Array.from({ length: counts.questions }, () => r.group('dns.question', 'Question', () => ({
    name: takeName(r, 'dns.name', 'Name'),
    type: TYPES[r.u16('dns.type', 'Type', (v) => TYPES[v] ?? String(v))],
    class: r.u16('dns.class', 'Class', (v) => (v === 1 ? 'IN, the internet' : String(v))),
  })));

  const record = () => {
    const name = takeName(r, 'dns.name', 'Name');
    const code = r.u16('dns.type', 'Type', (v) => TYPES[v] ?? String(v));
    if (code === 41) {
      const size = r.u16('dns.udpsize', 'Largest answer accepted', (v) => `${v} bytes`);
      r.u32('dns.ednsflags', 'Extended flags', (v) => (v & 0x8000 ? 'DNSSEC wanted' : 'none'));
      const n = r.u16('dns.rdlength', 'Options length');
      if (n) r.take(n, 'dns.options', 'Options', `${n} bytes`);
      return { name, type: 'OPT', size };
    }
    r.u16('dns.class', 'Class', (v) => (v === 1 ? 'IN, the internet' : String(v)));
    const ttl = r.u32('dns.ttl', 'Time to live', (v) => `${v} s`);
    const length = r.u16('dns.rdlength', 'Data length', (v) => `${v} bytes`);
    const type = TYPES[code] ?? String(code);
    const start = r.at;
    let data;
    if (code === 1 && length === 4) data = r.take(4, 'dns.a', 'IPv4 address', (b) => b.join('.')).join('.');
    else if (code === 28 && length === 16) data = ipv6(r.take(16, 'dns.aaaa', 'IPv6 address', ipv6));
    else if (code === 5 || code === 2) { data = takeName(r, 'dns.cname', code === 5 ? 'Real name' : 'Name server'); r.at = start + length; }
    else { r.take(length, 'dns.rdata', 'Data', `${length} bytes`); data = null; }
    return { name, type, ttl, data };
  };
  const section = (n, key, label) => Array.from({ length: n }, () => r.group(key, label, record));
  return {
    id, flags, response: !!(flags & 0x8000), truncated: !!(flags & 0x0200), rcode: flags & 15,
    questions,
    answers: section(counts.answers, 'dns.answer', 'Answer'),
    authority: section(counts.authority, 'dns.authority', 'Authority'),
    additional: section(counts.additional, 'dns.additional', 'Additional'),
    fields: r.fields,
  };
}

/** The addresses in an answer, after following any CNAMEs. @param {ReturnType<typeof parseMessage>} message @returns {string[]} */
export const addresses = (message) => message.answers.filter((a) => a.type === 'A' || a.type === 'AAAA').map((a) => a.data);
