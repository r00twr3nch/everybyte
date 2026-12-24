import { Reader, text, hex } from './bytes.js';

/** Just enough ASN.1 DER to read the certificates a web server sends (RFC 5280). */
export const OIDS = {
  '2.5.4.3': 'CN', '2.5.4.5': 'serialNumber', '2.5.4.6': 'C', '2.5.4.7': 'L', '2.5.4.8': 'ST', '2.5.4.10': 'O', '2.5.4.11': 'OU', '2.5.4.97': 'organizationId',
  '1.2.840.113549.1.1.1': 'RSA', '1.2.840.10045.2.1': 'EC', '1.3.101.112': 'Ed25519',
  '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521',
  '1.2.840.113549.1.1.5': 'RSA with SHA-1', '1.2.840.113549.1.1.11': 'RSA with SHA-256', '1.2.840.113549.1.1.12': 'RSA with SHA-384', '1.2.840.113549.1.1.13': 'RSA with SHA-512',
  '1.2.840.10045.4.3.2': 'ECDSA with SHA-256', '1.2.840.10045.4.3.3': 'ECDSA with SHA-384', '1.2.840.10045.4.3.4': 'ECDSA with SHA-512',
};
const SAN = '2.5.29.17';

/**
 * Open one tag-length-value and hand its contents to `fn`.
 * @param {Reader} r @param {(info: any) => any} fn @param {number} [expected]
 */
function open(r, fn, expected) {
  r.need(2);
  const start = r.at;
  const tag = r.bytes[r.at++];
  if (expected !== undefined && tag !== expected) throw new TypeError(`expected ASN.1 tag 0x${expected.toString(16)} at ${start}, found 0x${tag.toString(16)}`);
  let length = r.bytes[r.at++];
  if (length & 0x80) {
    const n = length & 0x7f;
    if (n === 0 || n > 4) throw new RangeError('unsupported ASN.1 length');
    r.need(n);
    length = 0;
    for (let i = 0; i < n; i++) length = length * 256 + r.bytes[r.at++];
  }
  return r.within(length, () => fn({ tag, start, body: r.at, end: r.at + length }));
}
const whole = (r, tag) => open(r, (t) => ({ tag: t.tag, body: r.bytes.subarray(t.body, t.end), der: r.bytes.subarray(t.start, t.end) }), tag);

function oid(/** @type {Uint8Array} */ b) {
  const out = [Math.min(2, Math.floor(b[0] / 40))];
  out.push(b[0] - out[0] * 40);
  for (let i = 1, v = 0; i < b.length; i++) {
    v = v * 128 + (b[i] & 0x7f);
    if (!(b[i] & 0x80)) { out.push(v); v = 0; }
  }
  return out.join('.');
}

function name(/** @type {Reader} */ r) {
  /** @type {Record<string, string>} */
  const out = {};
  open(r, () => {
    while (r.left) open(r, () => open(r, () => {
      const id = oid(whole(r, 0x06).body);
      out[OIDS[id] ?? id] ??= text(whole(r).body);
    }, 0x30), 0x31);
  }, 0x30);
  return out;
}

function time(/** @type {Reader} */ r) {
  const { tag, body } = whole(r);
  const s = text(body);
  const digits = tag === 0x17 ? (Number(s.slice(0, 2)) < 50 ? '20' : '19') + s : s;
  const [, Y, M, D, h, m, sec] = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)/.exec(digits);
  return new Date(Date.UTC(+Y, +M - 1, +D, +h, +m, +sec));
}

const algorithm = (/** @type {Reader} */ r) => open(r, () => {
  const id = oid(whole(r, 0x06).body);
  let parameter = null;
  if (r.left) { const p = whole(r); if (p.tag === 0x06) parameter = OIDS[oid(p.body)] ?? oid(p.body); }
  return { id, name: OIDS[id] ?? id, parameter };
}, 0x30);

export const nameText = (/** @type {Record<string, string>} */ n) => n.CN ?? n.O ?? Object.values(n)[0] ?? 'unnamed';
const day = (/** @type {Date} */ d) => d.toISOString().slice(0, 10);

/** @param {Uint8Array} der */
export function parseCertificate(der) {
  const r = new Reader(der);
  const cert = open(r, () => {
    const tbsStart = r.at;
    const tbs = open(r, () => {
      const span = (key, label, fn, show) => { const s = r.at; const v = fn(); r.mark(key, label, s, show(v)); return v; };
      if (r.bytes[r.at] === 0xa0) span('x509.version', 'Version', () => whole(r).body.at(-1), (v) => `v${v + 1}`);
      const serial = span('x509.serial', 'Serial number', () => hex(whole(r, 0x02).body).replace(/^00/, ''), (v) => v);
      algorithm(r);
      const issuer = span('x509.issuer', 'Issued by', () => name(r), (v) => [v.CN, v.O].filter(Boolean).join(', '));
      const validity = span('x509.validity', 'Valid', () => open(r, () => ({ from: time(r), to: time(r) }), 0x30), (v) => `${day(v.from)} to ${day(v.to)}`);
      const subject = span('x509.subject', 'Issued to', () => name(r), (v) => nameText(v));
      const keyStart = r.at;
      const key = span('x509.key', 'Public key', () => open(r, () => {
        const alg = algorithm(r);
        const bits = whole(r, 0x03).body;
        return { type: alg.name, curve: alg.parameter, bits: alg.name === 'RSA' ? rsaBits(bits.subarray(1)) : { 'P-256': 256, 'P-384': 384, 'P-521': 521 }[alg.parameter] ?? 256 };
      }, 0x30), (v) => (v.type === 'EC' ? `${v.curve} elliptic curve` : `${v.type}, ${v.bits} bits`));
      const spki = der.subarray(keyStart, r.at);
      /** @type {string[]} */
      let names = [];
      while (r.left) {
        const s = r.at;
        open(r, ({ tag }) => {
          if (tag !== 0xa3) return;
          open(r, () => {
            while (r.left) open(r, () => {
              const id = oid(whole(r, 0x06).body);
              let value = whole(r);
              if (value.tag === 0x01) value = whole(r);
              if (id === SAN) names = sans(value.body);
            }, 0x30);
          }, 0x30);
        });
        r.mark('x509.extensions', 'Extensions', s, names.length ? `good for ${names.length === 1 ? names[0] : `${names.length} names`}` : undefined);
      }
      return { serial, issuer, validity, subject, key, spki, names };
    }, 0x30);
    const tbsBytes = der.subarray(tbsStart, r.at);
    const sigStart = r.at;
    const sigAlg = algorithm(r);
    const signature = whole(r, 0x03).body.subarray(1);
    r.mark('x509.signature', 'Issuer’s signature', sigStart, sigAlg.name);
    return { ...tbs, tbs: tbsBytes, signature, signatureAlgorithm: sigAlg.name };
  }, 0x30);
  return { ...cert, der, fields: r.fields };
}

function rsaBits(/** @type {Uint8Array} */ b) {
  const r = new Reader(b);
  return open(r, () => { const n = whole(r, 0x02).body; whole(r); return (n.length - (n[0] === 0 ? 1 : 0)) * 8; }, 0x30);
}

function sans(/** @type {Uint8Array} */ b) {
  const r = new Reader(b);
  return open(r, () => {
    const out = [];
    while (r.left) { const { tag, body } = whole(r); if (tag === 0x82) out.push(text(body)); else if (tag === 0x87 && body.length === 4) out.push(body.join('.')); }
    return out;
  }, 0x30);
}

/** Does this certificate cover `host`? Wildcards match exactly one label (RFC 6125). */
export const covers = (/** @type {string[]} */ names, /** @type {string} */ host) => names.some((n) => {
  const [a, b] = [n.toLowerCase(), host.toLowerCase()];
  return a === b || (a.startsWith('*.') && b.indexOf('.') > 0 && b.slice(b.indexOf('.')) === a.slice(1));
});

/**
 * The certificates that lead from the site up to the root, each signed by the
 * next. Servers often send one more, signed by an older root for the sake of
 * older machines, and it has no part in this.
 * @template {{ subject: Record<string, string>, issuer: Record<string, string> }} C
 * @param {C[]} sent  @param {C | null} root
 */
export function climb(sent, root) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const path = [sent[0]];
  for (;;) {
    const { subject, issuer } = /** @type {C} */ (path.at(-1));
    if (root && same(issuer, root.subject)) return same(subject, root.subject) ? path : [...path, root];
    const next = sent.find((c) => !path.includes(c) && same(c.subject, issuer));
    if (!next) return path;
    path.push(next);
  }
}
