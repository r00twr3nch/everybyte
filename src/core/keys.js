import { concat, u16, vec8, utf8 } from './bytes.js';

/**
 * The TLS 1.3 key schedule (RFC 8446, section 7.1) on top of WebCrypto, so the
 * very same code negotiates the session in Node and decrypts it in a browser.
 */
export const SUITES = {
  0x1301: { id: 0x1301, name: 'TLS_AES_128_GCM_SHA256', hash: 'SHA-256', hashLength: 32, keyLength: 16 },
  0x1302: { id: 0x1302, name: 'TLS_AES_256_GCM_SHA384', hash: 'SHA-384', hashLength: 48, keyLength: 32 },
};
/** @typedef {typeof SUITES[0x1301]} Suite */

const { subtle } = crypto;
const NOTHING = new Uint8Array(0);

export const digest = async (/** @type {string} */ hash, /** @type {Uint8Array} */ data) => new Uint8Array(await subtle.digest(hash, /** @type {any} */ (data)));

/** @returns {Promise<Uint8Array>} */
export async function hmac(hash, key, data) {
  const k = await subtle.importKey('raw', key, { name: 'HMAC', hash }, false, ['sign']);
  return new Uint8Array(await subtle.sign('HMAC', k, data));
}

/** HKDF-Expand-Label: every secret in TLS 1.3 is grown from another one with a name attached. */
export async function expandLabel(hash, secret, label, context, length) {
  const info = concat(u16(length), vec8(utf8(`tls13 ${label}`)), vec8(context));
  /** @type {Uint8Array} */ let block = NOTHING;
  /** @type {Uint8Array} */ let out = NOTHING;
  for (let i = 1; out.length < length; i++) {
    block = await hmac(hash, secret, concat(block, info, [i]));
    out = concat(out, block);
  }
  return out.slice(0, length);
}

/** Early, handshake and master secret, from the shared Diffie-Hellman value. */
export async function schedule(/** @type {Suite} */ suite, /** @type {Uint8Array} */ shared, psk = new Uint8Array(suite.hashLength)) {
  const { hash, hashLength } = suite;
  const zeros = new Uint8Array(hashLength);
  const empty = await digest(hash, NOTHING);
  const early = await hmac(hash, zeros, psk);
  const handshake = await hmac(hash, await expandLabel(hash, early, 'derived', empty, hashLength), shared);
  const master = await hmac(hash, await expandLabel(hash, handshake, 'derived', empty, hashLength), zeros);
  const derive = (secret, label, transcript) => expandLabel(hash, secret, label, transcript, hashLength);
  return {
    early, handshake, master,
    handshakeSecrets: async (transcript) => ({ client: await derive(handshake, 'c hs traffic', transcript), server: await derive(handshake, 's hs traffic', transcript) }),
    applicationSecrets: async (transcript) => ({ client: await derive(master, 'c ap traffic', transcript), server: await derive(master, 's ap traffic', transcript) }),
  };
}

export const trafficKey = async (/** @type {Suite} */ suite, secret) => ({
  key: await expandLabel(suite.hash, secret, 'key', NOTHING, suite.keyLength),
  iv: await expandLabel(suite.hash, secret, 'iv', NOTHING, 12),
});

export async function finishedMac(/** @type {Suite} */ suite, secret, transcript) {
  return hmac(suite.hash, await expandLabel(suite.hash, secret, 'finished', NOTHING, suite.hashLength), transcript);
}

/** One direction of an encrypted connection: a key, an IV, and a counter that never repeats. */
export class RecordCipher {
  constructor(key, iv) { this.key = key; this.iv = iv; this.sequence = 0; }

  static async create(/** @type {Suite} */ suite, secret) {
    const { key, iv } = await trafficKey(suite, secret);
    return new RecordCipher(await subtle.importKey('raw', /** @type {any} */ (key), 'AES-GCM', false, ['encrypt', 'decrypt']), iv);
  }

  nonce() {
    const n = this.iv.slice();
    for (let i = 0, s = this.sequence; i < 6; i++, s = Math.floor(s / 256)) n[11 - i] ^= s % 256;
    this.sequence++;
    return n;
  }

  /** Decrypt a whole record, header included. Throws if a single bit was changed on the way. */
  async open(/** @type {Uint8Array} */ record) {
    const nonce = this.nonce();
    let plain;
    try {
      plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: record.slice(0, 5) }, this.key, record.slice(5)));
    } catch { throw new Error('the authentication tag does not match, so this record was changed or the key is wrong'); }
    let end = plain.length - 1;
    while (end > 0 && plain[end] === 0) end--;
    return { type: plain[end], content: plain.slice(0, end) };
  }

  async seal(type, /** @type {Uint8Array} */ content) {
    const header = Uint8Array.from([23, 3, 3, ...u16(content.length + 17)]);
    const sealed = await subtle.encrypt({ name: 'AES-GCM', iv: this.nonce(), additionalData: header }, this.key, /** @type {any} */ (concat(content, [type])));
    return concat(header, new Uint8Array(sealed));
  }
}

const SCHEMES = {
  0x0403: ['ECDSA', 'SHA-256'], 0x0503: ['ECDSA', 'SHA-384'], 0x0603: ['ECDSA', 'SHA-512'],
  0x0804: ['RSA-PSS', 'SHA-256'], 0x0805: ['RSA-PSS', 'SHA-384'], 0x0806: ['RSA-PSS', 'SHA-512'], 0x0807: ['Ed25519', null],
  'RSA with SHA-256': ['RSASSA-PKCS1-v1_5', 'SHA-256'], 'RSA with SHA-384': ['RSASSA-PKCS1-v1_5', 'SHA-384'], 'RSA with SHA-512': ['RSASSA-PKCS1-v1_5', 'SHA-512'],
  'ECDSA with SHA-256': ['ECDSA', 'SHA-256'], 'ECDSA with SHA-384': ['ECDSA', 'SHA-384'], 'ECDSA with SHA-512': ['ECDSA', 'SHA-512'], Ed25519: ['Ed25519', null],
};

/** ASN.1 wraps the two halves of an ECDSA signature, WebCrypto wants them bare and padded. */
function rawEcdsa(/** @type {Uint8Array} */ der, size) {
  const out = new Uint8Array(size * 2);
  let at = der[1] & 0x80 ? 3 : 2;
  for (const half of [0, 1]) {
    const length = der[at + 1];
    const n = der.subarray(at + 2, at + 2 + length);
    const trimmed = n.subarray(Math.max(0, n.length - size));
    out.set(trimmed, half * size + size - trimmed.length);
    at += 2 + length;
  }
  return out;
}

/**
 * @param {number | string} scheme  A TLS SignatureScheme, or an X.509 algorithm name.
 * @param {{ spki: Uint8Array, key: { type: string, curve: string | null } }} signer
 */
export async function verifySignature(scheme, signer, signature, data) {
  const [name, hash] = SCHEMES[scheme] ?? [];
  if (!name) throw new Error(`unsupported signature algorithm ${scheme}`);
  const curve = signer.key.curve;
  const algorithm = name === 'ECDSA' ? { name, namedCurve: curve } : hash ? { name, hash } : { name };
  const key = await subtle.importKey('spki', /** @type {any} */ (signer.spki), algorithm, false, ['verify']);
  const parameters = name === 'RSA-PSS' ? { name, saltLength: { 'SHA-256': 32, 'SHA-384': 48, 'SHA-512': 64 }[hash] } : { name, hash };
  const sig = name === 'ECDSA' ? rawEcdsa(signature, { 'P-256': 32, 'P-384': 48, 'P-521': 66 }[curve]) : signature;
  return subtle.verify(parameters, key, sig, data);
}
