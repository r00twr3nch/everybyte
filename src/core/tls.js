import { Reader, concat, hex, shift, text, u16, u8, utf8, vec16, vec24, vec8 } from './bytes.js';
import { SUITES } from './keys.js';
import { nameText, parseCertificate } from './x509.js';

/** TLS 1.3 messages, written and read by hand (RFC 8446, section 4). */
export const CONTENT = { 20: 'change cipher spec', 21: 'alert', 22: 'handshake', 23: 'application data' };
export const MESSAGES = { 1: 'ClientHello', 2: 'ServerHello', 4: 'NewSessionTicket', 8: 'EncryptedExtensions', 11: 'Certificate', 13: 'CertificateRequest', 15: 'CertificateVerify', 20: 'Finished', 24: 'KeyUpdate' };
export const GROUPS = { 0x0017: 'P-256', 0x0018: 'P-384', 0x001d: 'X25519', 0x11ec: 'X25519MLKEM768' };
export const SIGNATURES = {
  0x0403: 'ECDSA P-256 SHA-256', 0x0503: 'ECDSA P-384 SHA-384', 0x0603: 'ECDSA P-521 SHA-512',
  0x0804: 'RSA-PSS SHA-256', 0x0805: 'RSA-PSS SHA-384', 0x0806: 'RSA-PSS SHA-512', 0x0807: 'Ed25519',
  0x0401: 'RSA SHA-256', 0x0501: 'RSA SHA-384', 0x0601: 'RSA SHA-512',
};
/** In the order we would like them. The plain RSA ones are only allowed inside certificates. */
const PREFERRED = [0x0403, 0x0804, 0x0503, 0x0805, 0x0806, 0x0807, 0x0603, 0x0401, 0x0501, 0x0601];
export const ALERTS = {
  0: 'close notify', 10: 'unexpected message', 20: 'bad record MAC', 40: 'handshake failure', 42: 'bad certificate', 47: 'illegal parameter', 48: 'unknown CA',
  50: 'decode error', 51: 'decrypt error', 70: 'protocol version', 71: 'insufficient security', 80: 'internal error', 86: 'inappropriate fallback', 109: 'missing extension', 110: 'unsupported extension', 112: 'unrecognized name', 116: 'certificate required', 120: 'no application protocol',
};
const EXTENSIONS = { 0: 'server_name', 5: 'status_request', 10: 'supported_groups', 13: 'signature_algorithms', 16: 'alpn', 18: 'signed_certificate_timestamp', 43: 'supported_versions', 45: 'psk_key_exchange_modes', 51: 'key_share' };
const RETRY = 'cf21ad74e59a6111be1d8c021e65b891c2a211167abb8c5e079e09e2c8a8339c';

const isAddress = (/** @type {string} */ host) => /^[\d.]+$/.test(host) || host.includes(':');
const message = (type, ...body) => concat(u8(type), vec24(...body));
const extension = (type, ...body) => concat(u16(type), vec16(...body));
export const record = (type, body, version = 0x0303) => concat(u8(type), u16(version), vec16(body));

/** @param {{ host: string, random: Uint8Array, sessionId: Uint8Array, shares: [number, Uint8Array][], alpn?: string[] }} hello */
export function buildClientHello({ host, random, sessionId, shares, alpn = ['http/1.1'] }) {
  return message(1,
    u16(0x0303), random, vec8(sessionId),
    vec16(u16(0x1301), u16(0x1302)),
    vec8([0]),
    vec16(
      ...(isAddress(host) ? [] : [extension(0, vec16([0], vec16(utf8(host))))]),
      extension(10, vec16(...shares.map(([group]) => u16(group)))),
      extension(13, vec16(...PREFERRED.map(u16))),
      extension(16, vec16(...alpn.map((p) => vec8(utf8(p))))),
      extension(43, vec8(u16(0x0304))),
      extension(51, vec16(...shares.map(([group, key]) => concat(u16(group), vec16(key))))),
    ));
}

export const buildFinished = (/** @type {Uint8Array} */ mac) => message(20, mac);
export const buildEmptyCertificate = (/** @type {Uint8Array} */ context) => message(11, vec8(context), vec24());

/** What CertificateVerify actually signs: 64 spaces, a label, a zero, and the transcript so far. */
export const signedContent = (transcript) => concat(new Uint8Array(64).fill(0x20), utf8('TLS 1.3, server CertificateVerify'), [0], transcript);

const version = (v) => ({ 0x0301: '1.0 (kept for old middleboxes)', 0x0303: '1.2 (kept for old middleboxes)', 0x0304: '1.3' }[v] ?? `0x${v.toString(16)}`);
const list = (r, read) => { const out = []; while (r.left) out.push(read()); return out; };

/** Extensions carry nearly everything interesting in TLS 1.3. */
function readExtensions(/** @type {Reader} */ r, from) {
  /** @type {Record<string, any>} */
  const found = {};
  const total = r.u16('tls.length', 'Extensions length', (v) => `${v} bytes`);
  r.within(total, () => {
    while (r.left) r.group('tls.extension', 'Extension', (field) => {
      const type = r.u16('tls.exttype', 'Type', (v) => `${v}, ${EXTENSIONS[v] ?? 'unknown'}`);
      const size = r.u16('tls.length', 'Length', (v) => `${v} bytes`);
      const name = EXTENSIONS[type] ?? `extension ${type}`;
      field.name = name;
      field.key = `tls.ext.${name}`;
      r.within(size, () => {
        const body = () => r.take(r.left, 'tls.extbody', 'Contents');
        if (type === 0 && r.left) {
          r.u16('tls.length', 'List length'); r.u8('tls.sni.type', 'Name type', () => 'host name');
          const n = r.u16('tls.length', 'Name length', (v) => `${v} bytes`);
          found.serverName = text(r.take(n, 'tls.sni', 'Host name, in the clear', text));
        } else if (type === 10) {
          r.u16('tls.length', 'List length');
          found.groups = list(r, () => r.u16('tls.group', 'Key exchange', (v) => GROUPS[v] ?? `0x${v.toString(16)}`));
        } else if (type === 13) {
          r.u16('tls.length', 'List length');
          found.signatures = list(r, () => r.u16('tls.sigalg', 'Signature', (v) => SIGNATURES[v] ?? `0x${v.toString(16)}`));
        } else if (type === 16) {
          r.u16('tls.length', 'List length');
          found.alpn = list(r, () => { const n = r.u8('tls.length', 'Length'); return text(r.take(n, 'tls.alpn', 'Protocol', text)); });
        } else if (type === 43) {
          if (from === 'client') r.u8('tls.length', 'List length');
          found.versions = list(r, () => r.u16('tls.version13', 'TLS version', version));
        } else if (type === 51) {
          if (from === 'client') r.u16('tls.length', 'List length');
          found.shares = list(r, () => {
            const group = r.u16('tls.group', 'Key exchange', (v) => GROUPS[v] ?? `0x${v.toString(16)}`);
            if (!r.left) return [group, new Uint8Array(0)];
            const n = r.u16('tls.length', 'Key length', (v) => `${v} bytes`);
            return [group, r.take(n, 'tls.publickey', `${GROUPS[group] ?? ''} public key`.trim(), from === 'client' ? 'the client’s half' : 'the server’s half')];
          });
        } else if (r.left) body();
      });
    });
  });
  return found;
}

/**
 * Read one handshake message, header included.
 * @param {Reader} r
 * @returns {any}
 */
export function readMessage(r) {
  const start = r.at;
  return r.group('tls.message', 'Handshake message', (field) => {
    const type = r.u8('tls.msgtype', 'Message type', (v) => `${v}, ${MESSAGES[v] ?? 'unknown'}`);
    field.name = MESSAGES[type] ?? `message ${type}`;
    const length = r.u24('tls.length', 'Length', (v) => `${v} bytes`);
    return r.within(length, () => {
      const out = { type, name: field.name, bytes: r.bytes.subarray(start, r.at + length) };
      if (type === 1 || type === 2) {
        r.u16('tls.legacyversion', 'Version', version);
        const random = r.take(32, 'tls.random', type === 1 ? 'Client random' : 'Server random', '32 random bytes');
        const n = r.u8('tls.length', 'Session id length', (v) => `${v} bytes`);
        const sessionId = r.take(n, 'tls.sessionid', 'Session id', 'unused in 1.3, kept for old middleboxes');
        const pick = (v) => SUITES[v]?.name ?? `0x${v.toString(16)}`;
        let suites;
        if (type === 1) {
          const m = r.u16('tls.length', 'Cipher list length', (v) => `${v} bytes`);
          suites = r.within(m, () => list(r, () => r.u16('tls.suite', 'Cipher offered', pick)));
          const c = r.u8('tls.length', 'Compression length');
          r.take(c, 'tls.compression', 'Compression', 'none, since it leaked secrets in 2012');
        } else {
          suites = [r.u16('tls.suite', 'Cipher chosen', pick)];
          r.u8('tls.compression', 'Compression', () => 'none');
        }
        return { ...out, random, sessionId, suites, suite: suites[0], retry: hex(random) === RETRY, ...readExtensions(r, type === 1 ? 'client' : 'server') };
      }
      if (type === 8) return { ...out, ...readExtensions(r, 'server') };
      if (type === 11) {
        const c = r.u8('tls.length', 'Context length');
        if (c) r.take(c, 'tls.context', 'Context');
        const total = r.u24('tls.length', 'Certificates length', (v) => `${v} bytes`);
        const certificates = r.within(total, () => list(r, () => r.group('tls.certificate', 'Certificate', (f) => {
          const n = r.u24('tls.length', 'Length', (v) => `${v} bytes`);
          const at = r.at;
          const parsed = parseCertificate(r.take(n));
          f.name = `Certificate for ${nameText(parsed.subject)}`;
          const inner = shift(parsed.fields, at);
          const first = inner[0]?.start ?? at;
          r.scope.push({ key: 'x509.wrapper', name: 'DER wrapper', start: at, end: first });
          let cursor = first;
          for (const child of inner) {
            if (child.start > cursor) r.scope.push({ key: 'x509.wrapper', name: 'Signature algorithm', start: cursor, end: child.start });
            r.scope.push(child); cursor = child.end;
          }
          const e = r.u16('tls.length', 'Extensions length');
          if (e) r.take(e, 'tls.extbody', 'Certificate extensions', `${e} bytes`);
          return parsed;
        })));
        return { ...out, certificates };
      }
      if (type === 13) { const c = r.u8('tls.length', 'Context length'); const context = r.take(c, 'tls.context', 'Context'); r.take(r.left, 'tls.extbody', 'Extensions'); return { ...out, context }; }
      if (type === 15) {
        const scheme = r.u16('tls.sigalg', 'Signature algorithm', (v) => SIGNATURES[v] ?? `0x${v.toString(16)}`);
        const n = r.u16('tls.length', 'Signature length', (v) => `${v} bytes`);
        return { ...out, scheme, signature: r.take(n, 'tls.signature', 'Signature over the conversation so far') };
      }
      if (type === 20) return { ...out, mac: r.take(length, 'tls.finished', 'Fingerprint of the conversation so far') };
      r.take(length, 'tls.extbody', 'Contents');
      return out;
    });
  });
}

/** @param {Uint8Array} bytes */
export function parseMessages(bytes) {
  const r = new Reader(bytes);
  const messages = [];
  while (r.left) messages.push(readMessage(r));
  return { messages, fields: r.fields };
}

/** Read one record as it looked on the wire, encrypted or not. @param {Uint8Array} bytes */
export function parseRecord(bytes) {
  const r = new Reader(bytes);
  const { type, length } = r.group('tls.record', 'Record header', () => ({
    type: r.u8('tls.contenttype', 'Content type', (v) => `${v}, ${CONTENT[v] ?? 'unknown'}`),
    version: r.u16('tls.legacyversion', 'Version', version),
    length: r.u16('tls.length', 'Length', (v) => `${v} bytes`),
  }));
  let messages = [];
  if (type === 22) messages = r.within(length, () => list(r, () => readMessage(r)));
  else if (type === 21) { r.u8('tls.alertlevel', 'Level', (v) => (v === 2 ? 'fatal' : 'warning')); r.u8('tls.alert', 'Reason', (v) => ALERTS[v] ?? String(v)); }
  else if (type === 20) r.take(length, 'tls.ccs', 'Nothing', 'a decoy that makes TLS 1.3 look like 1.2');
  else {
    r.take(Math.max(0, length - 16), 'tls.ciphertext', 'Encrypted data', (b) => `${b.length} bytes`);
    r.take(Math.min(16, length), 'tls.tag', 'Authentication tag', 'breaks if any bit above changes');
  }
  return { type, length, messages, fields: r.fields };
}

/** How many bytes the record at the start of `b` needs, or 0 if its header is not here yet. */
export const recordSize = (/** @type {Uint8Array} */ b) => (b.length < 5 ? 0 : 5 + ((b[3] << 8) | b[4]));
