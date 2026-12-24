import { Reader, concat, text } from './bytes.js';
import { addresses, parseMessage } from './dns.js';
import { parseReport, report } from './hid.js';
import { inflate, parseHead, readBody } from './http.js';
import { parseHtml, resources, walk } from './html.js';
import { FLAGS, buildTcp, parsePacket } from './ip.js';
import { SUITES, schedule } from './keys.js';
import { replay } from './client.js';
import { SIGNATURES, parseMessages, parseRecord } from './tls.js';
import { dissect } from './url.js';
import { climb, nameText, parseCertificate } from './x509.js';

/** From top to bottom, the layers a page load passes through. */
export const LAYERS = /** @type {const} */ (['keyboard', 'address', 'dns', 'tcp', 'tls', 'http', 'page']);

/**
 * @typedef {object} Packet
 * @property {string} label
 * @property {'out' | 'in' | null} dir
 * @property {Uint8Array} bytes
 * @property {import('./bytes.js').Field[]} fields
 * @property {'recorded' | 'rebuilt'} origin  Whether these bytes were on the wire, or are what they must have looked like.
 * @property {{ bytes: Uint8Array, fields: import('./bytes.js').Field[] }} [wire]  The encrypted record these bytes came out of.
 * @property {number} [record]  Index of that record in the trace.
 *
 * @typedef {{ id: string, layer: typeof LAYERS[number], at: number, until: number, data: Record<string, any>, packets: Packet[] }} Step
 * @typedef {{ t: number, dir: 'out' | 'in', size: number, layer: string }} Event
 */

/** gzip has a ten byte header, and it is a small time capsule of 1992. */
function readGzip(/** @type {Uint8Array} */ body, complete) {
  const r = new Reader(body);
  r.take(2, 'gzip.magic', 'Magic number', 'this is gzip');
  r.u8('gzip.method', 'Method', (v) => (v === 8 ? '8, deflate' : String(v)));
  const flags = r.u8('gzip.flags', 'Flags', (v) => (v ? `0b${v.toString(2)}` : 'none'));
  r.take(4, 'gzip.time', 'Modified', (b) => (b.some(Boolean) ? new Date((b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) * 1000).toISOString().slice(0, 10) : 'not saying'));
  r.u8('gzip.extra', 'Effort', (v) => ({ 2: 'smallest', 4: 'fastest' }[v] ?? 'unspecified'));
  r.u8('gzip.os', 'Made on', (v) => ({ 0: 'MS-DOS', 3: 'Unix', 255: 'unknown' }[v] ?? `system ${v}`));
  if (!flags && complete && r.left > 8) {
    r.take(r.left - 8, 'gzip.data', 'Compressed page', (b) => `${b.length} bytes`);
    r.take(4, 'gzip.crc', 'Checksum'); r.take(4, 'gzip.size', 'Unpacked size', (b) => `${(b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0} bytes`);
  } else r.take(r.left, 'gzip.data', 'Compressed page', (b) => `${b.length} bytes`);
  return r.fields;
}

/**
 * Turn a trace into the steps people walk through. Nothing here is remembered
 * from the recording except bytes: every number comes from parsing them again.
 * @param {import('./trace.js').Trace & { failure?: { layer: string, message: string } }} trace
 */
export async function tell(trace) {
  const target = dissect(trace.typed ?? trace.url);
  const { marks } = trace;
  /** @type {Step[]} */ const steps = [];
  /** @type {Event[]} */ const events = [];
  /** @type {(id: string, layer: typeof LAYERS[number], at: number, until: number, data?: any, packets?: Packet[]) => void} */
  const add = (id, layer, at, until, data = {}, packets = []) => { steps.push({ id, layer, at, until, data: { host: target.host, secure: target.secure, ...data }, packets }); };
  /** @returns {Packet} */
  const packet = (label, dir, bytes, fields, extra = {}) => ({ label, dir, bytes, fields, origin: 'recorded', ...extra });
  const finish = (extra = {}) => {
    if (trace.failure) { const last = steps.at(-1); add('stopped', /** @type {any} */ (LAYERS.includes(/** @type {any} */ (trace.failure.layer)) ? trace.failure.layer : 'tcp'), last.until, last.until, { reason: trace.failure.message, layer: trace.failure.layer }); }
    return { steps, events, target, total: steps.at(-1).until, ...extra };
  };

  const down = report('Enter');
  add('key', 'keyboard', 0, 0, {}, [packet('Enter', 'in', down, parseReport(down).fields, { origin: 'rebuilt' })]);
  const filled = (key) => target.parts.some((p) => p.key === key && p.implied);
  add('url', 'address', 0, 0, { parts: target.parts, port: target.port, path: target.path, filled: { scheme: filled('url.scheme'), port: filled('url.port') } });

  if (trace.dns) {
    const { query, answer, server } = trace.dns;
    const [q, a] = [parseMessage(query), parseMessage(answer)];
    const [from, to] = marks.dns;
    const final = a.answers.filter((r) => r.type === 'A' || r.type === 'AAAA');
    events.push({ t: from, dir: 'out', size: query.length, layer: 'dns' }, { t: to, dir: 'in', size: answer.length, layer: 'dns' });
    add('ask', 'dns', from, from, { server, size: query.length, doh: trace.dns.transport === 'https' }, [packet('DNS question', 'out', query, q.fields)]);
    add('answer', 'dns', from, to, { server, ms: to - from, size: answer.length, address: trace.tcp?.remote.address ?? addresses(a)[0], ttl: final[0]?.ttl ?? 0, aliases: a.answers.filter((r) => r.type === 'CNAME').map((r) => r.data), count: final.length }, [packet('DNS answer', 'in', answer, a.fields)]);
  }
  if (!trace.tcp || !marks.tcp) return finish();

  const { local, remote } = trace.tcp;
  const [dial, open] = marks.tcp;
  const segment = (label, dir, flags, seq, ack) => {
    const bytes = buildTcp({ from: dir === 'out' ? local : remote, to: dir === 'out' ? remote : local, seq, ack, flags });
    events.push({ t: dir === 'out' && flags === FLAGS.SYN ? dial : open, dir, size: bytes.length, layer: 'tcp' });
    return packet(label, dir, bytes, parsePacket(bytes).fields, { origin: 'rebuilt' });
  };
  add('connect', 'tcp', dial, open, { ms: open - dial, address: remote.address, port: remote.port, km: Math.round((open - dial) * 100) }, [
    segment('SYN', 'out', FLAGS.SYN, 1000, 0),
    segment('SYN, ACK', 'in', FLAGS.SYN | FLAGS.ACK, 5000, 1001),
    segment('ACK', 'out', FLAGS.ACK, 1001, 5001),
  ]);

  /** @type {{ dir: string, t: number, bytes: Uint8Array, wire?: Packet['wire'], record?: number }[]} */
  let app;
  if (trace.tls) {
    const { records, suite: id, group, trust, secrets } = trace.tls;
    if (!secrets) return finish();
    const suite = SUITES[id];
    const played = await replay(records, { suite: id, secrets });
    for (const r of records) events.push({ t: r.t, dir: r.dir, size: r.bytes.length, layer: 'tls' });
    const raw = (r) => ({ bytes: r.bytes, fields: parseRecord(r.bytes).fields });
    const inside = (dir, name) => {
      for (const r of played) for (const m of r.messages ?? []) if (r.dir === dir && m.name === name) return { at: r.t, message: m, packet: packet(name, dir, m.bytes, parseMessages(m.bytes).fields, { wire: raw(r), record: r.index }) };
      return null;
    };
    const [hello, reply] = [records.find((r) => r.dir === 'out'), records.find((r) => r.dir === 'in')];
    const offered = parseRecord(hello.bytes).messages[0];
    add('hello', 'tls', marks.tls?.[0] ?? hello.t, hello.t, { size: hello.bytes.length, suites: offered.suites.length, groups: offered.groups }, [packet('ClientHello', 'out', hello.bytes, raw(hello).fields)]);
    const keys = await schedule(suite, secrets.shared);
    add('agree', 'tls', hello.t, reply.t, { ms: reply.t - hello.t, suite: suite.name, group, secrets, handshake: keys.handshake, master: keys.master }, [packet('ServerHello', 'in', reply.bytes, raw(reply).fields)]);
    const [cert, proof, theirs, ours] = [inside('in', 'Certificate'), inside('in', 'CertificateVerify'), inside('in', 'Finished'), inside('out', 'Finished')];
    if (!cert || !proof) return finish();
    const chain = cert.message.certificates;
    const leaf = chain[0];
    add('certificate', 'tls', reply.t, cert.at, { size: cert.message.bytes.length, subject: nameText(leaf.subject), issuer: nameText(leaf.issuer), names: leaf.names, from: leaf.validity.from, to: leaf.validity.to, path: climb(chain, trust.root && parseCertificate(trust.root.der)), trust }, [cert.packet]);
    add('proof', 'tls', cert.at, marks.tls?.[1] ?? theirs.at, { algorithm: SIGNATURES[proof.message.scheme], ms: marks.tls ? marks.tls[1] - marks.tls[0] : 0 }, [proof.packet, theirs?.packet, ours?.packet].filter(Boolean));
    app = played.filter((r) => r.type === 23).map((r) => ({ dir: r.dir, t: r.t, bytes: r.content, wire: raw(r), record: r.index }));
  } else {
    app = (trace.plain?.chunks ?? []).map((c) => { events.push({ t: c.t, dir: c.dir, size: c.bytes.length, layer: 'http' }); return { ...c }; });
  }

  const asked = app.find((c) => c.dir === 'out');
  const answers = app.filter((c) => c.dir === 'in');
  if (!asked || !marks.http) return finish();
  const request = parseHead(asked.bytes);
  add('request', 'http', marks.http[0], marks.http[0], { ms: marks.http[0], method: request.method, path: request.path, size: asked.bytes.length, wireSize: asked.wire?.bytes.length ?? asked.bytes.length, lines: text(asked.bytes) }, [packet('Request', 'out', asked.bytes, request.fields, { wire: asked.wire, record: asked.record })]);
  if (!answers.length) return finish();

  const data = concat(...answers.map((c) => c.bytes));
  const head = parseHead(data);
  const { body, framing } = readBody(head, data.subarray(head.size), true);
  add('response', 'http', marks.http[0], marks.firstByte, { ms: marks.firstByte - marks.http[0], status: head.status, reason: head.reason, headers: head.headers, location: head.get('location'), server: head.get('server'), size: head.size }, [packet('Response headers', 'in', data.slice(0, head.size), head.fields, { wire: answers[0].wire, record: answers[0].record })]);

  const encoding = head.get('content-encoding');
  const { bytes: plain, complete } = await inflate(body, encoding);
  const zipped = plain !== body && body.length > 10;
  const bodyReader = new Reader(body);
  if (!zipped && body.length) bodyReader.take(body.length, 'http.body', 'Page', `${body.length} bytes`);
  add('unpack', 'http', marks.firstByte, marks.http[1], { wire: body.length, size: plain.length, encoding: zipped ? encoding : null, framing, truncated: trace.truncated || !complete, ratio: body.length ? plain.length / body.length : 1 }, body.length ? [packet(zipped ? 'Compressed page' : 'Page', 'in', body, zipped ? readGzip(body, complete && !trace.truncated) : bodyReader.fields)] : []);

  const isHtml = /html/i.test(head.get('content-type') ?? '') || /^\s*<(!doctype|html|head|title|header)/i.test(text(plain.subarray(0, 200)));
  if (!isHtml || !plain.length) return finish({ html: null, head });
  const html = text(plain);
  const { root, tokens } = parseHtml(html);
  let elements = 0, depth = 0;
  walk(root, (n, d) => { if (n.kind === 'element' && n.tag !== '#document') { elements++; depth = Math.max(depth, d); } });
  const more = resources(root);
  const end = marks.http[1];
  add('tree', 'page', end, end, { elements, depth, tokens: tokens.length, truncated: trace.truncated });
  add('boxes', 'page', end, end, { elements });
  add('pixels', 'page', end, end, { resources: more, total: end });
  return finish({ html, root, tokens, head });
}
