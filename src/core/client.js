import { Reader, concat, equal, random as randomBytes } from './bytes.js';
import { SUITES, RecordCipher, digest, finishedMac, schedule, verifySignature } from './keys.js';
import { ALERTS, GROUPS, buildClientHello, buildEmptyCertificate, buildFinished, parseMessages, readMessage, record, signedContent } from './tls.js';

const { subtle } = crypto;
export class TlsError extends Error {
  /** @param {string} message @param {{ alert?: number, layer?: string }} [info] */
  constructor(message, { alert, layer = 'tls' } = {}) { super(message); this.name = 'TlsError'; this.alert = alert; this.layer = layer; }
}

const KINDS = { 0x001d: { name: 'X25519' }, 0x0017: { name: 'ECDH', namedCurve: 'P-256' } };

/** A key pair that lives for one connection and is then forgotten. */
async function ephemeral(group) {
  const pair = /** @type {CryptoKeyPair} */ (await subtle.generateKey(KINDS[group], true, ['deriveBits']));
  return { group, privateKey: pair.privateKey, publicKey: new Uint8Array(await subtle.exportKey('raw', pair.publicKey)) };
}

async function agree(share, theirs) {
  const kind = KINDS[share.group];
  const key = await subtle.importKey('raw', theirs, kind, false, []);
  return new Uint8Array(await subtle.deriveBits({ name: kind.name, public: key }, share.privateKey, 256));
}

/**
 * A TLS 1.3 client handshake, start to finish. It does not know about sockets:
 * hand it a way to send bytes and a way to receive whole records.
 *
 * @param {object} io
 * @param {string} io.host
 * @param {(bytes: Uint8Array) => void} io.send
 * @param {() => Promise<Uint8Array>} io.receive
 * @param {() => number} [io.now]
 */
export async function connect({ host, send, receive, now = () => performance.now() }) {
  /** @type {{ dir: 'out' | 'in', t: number, bytes: Uint8Array }[]} */
  const records = [];
  const write = (bytes) => { records.push({ dir: 'out', t: now(), bytes }); send(bytes); };
  const read = async () => {
    const bytes = await receive();
    records.push({ dir: 'in', t: now(), bytes });
    if (bytes[0] === 21) throw refused(bytes[6], true);
    return bytes;
  };

  const shares = [await ephemeral(0x001d), await ephemeral(0x0017)];
  const clientRandom = randomBytes(32);
  const hello = buildClientHello({ host, random: clientRandom, sessionId: randomBytes(32), shares: shares.map((s) => [s.group, s.publicKey]) });
  let transcript = hello;
  write(record(22, hello, 0x0301));

  const first = await read();
  if (first[0] !== 22) throw new TlsError('the server answered with something that is not a TLS handshake');
  const reader = new Reader(first, 5);
  const serverHello = readMessage(reader);
  if (serverHello.type !== 2) throw new TlsError(`expected a ServerHello, got ${serverHello.name}`);
  if (serverHello.retry) throw new TlsError('the server wants a key exchange everybyte does not offer');
  if (!serverHello.versions?.includes(0x0304)) throw new TlsError('this server only speaks TLS 1.2 or older, everybyte only speaks 1.3', { alert: 70 });
  const suite = SUITES[serverHello.suite];
  const [group, theirs] = serverHello.shares?.[0] ?? [];
  const mine = shares.find((s) => s.group === group);
  if (!suite || !mine) throw new TlsError('the server chose something that was never offered', { alert: 47 });
  if (reader.left) throw new TlsError('the server went on in the clear after its ServerHello', { alert: 10 });
  transcript = concat(transcript, serverHello.bytes);

  const shared = await agree(mine, theirs);
  const keys = await schedule(suite, shared);
  const handshake = await keys.handshakeSecrets(await digest(suite.hash, transcript));
  const [seal, open] = [await RecordCipher.create(suite, handshake.client), await RecordCipher.create(suite, handshake.server)];

  let pending = new Uint8Array(0);
  let encryptedExtensions, certificate, request, done = false;
  while (!done) {
    if (!whole(pending)) {
      const bytes = await read();
      if (bytes[0] === 20) continue;
      const { type, content } = await open.open(bytes);
      if (type === 21) throw refused(content[1]);
      if (type !== 22) throw new TlsError('the server sent data before finishing the handshake', { alert: 10 });
      pending = concat(pending, content);
      continue;
    }
    const size = whole(pending);
    const m = parseMessages(pending.slice(0, size)).messages[0];
    pending = pending.subarray(size);
    const before = await digest(suite.hash, transcript);
    if (m.type === 8) encryptedExtensions = m;
    else if (m.type === 13) request = m;
    else if (m.type === 11) {
      certificate = m;
      if (!m.certificates.length) throw new TlsError('the server sent no certificate', { alert: 50 });
    } else if (m.type === 15) {
      const ok = await verifySignature(m.scheme, { spki: certificate.certificates[0].spki, key: certificate.certificates[0].key }, m.signature, signedContent(before));
      if (!ok) throw new TlsError('the server could not prove it owns its certificate', { alert: 51 });
      certificate.proven = true;
    } else if (m.type === 20) {
      if (!certificate?.proven) throw new TlsError('the server never proved who it is', { alert: 10 });
      if (!equal(m.mac, await finishedMac(suite, handshake.server, before))) throw new TlsError('the two sides disagree about what was said, someone may be in the middle', { alert: 51 });
      done = true;
    } else throw new TlsError(`did not expect ${m.name} here`, { alert: 10 });
    transcript = concat(transcript, m.bytes);
  }

  const application = await keys.applicationSecrets(await digest(suite.hash, transcript));
  write(record(20, [1]));
  if (request) {
    const none = buildEmptyCertificate(request.context);
    transcript = concat(transcript, none);
    write(await seal.seal(22, none));
  }
  write(await seal.seal(22, buildFinished(await finishedMac(suite, handshake.client, await digest(suite.hash, transcript)))));

  const [sealApp, openApp] = [await RecordCipher.create(suite, application.client), await RecordCipher.create(suite, application.server)];
  return {
    records, suite, group: GROUPS[group], alpn: encryptedExtensions?.alpn?.[0] ?? null,
    certificates: certificate.certificates,
    secrets: { clientRandom, shared, clientHandshake: handshake.client, serverHandshake: handshake.server, clientApplication: application.client, serverApplication: application.server },
    write: async (/** @type {Uint8Array} */ data) => write(await sealApp.seal(23, data)),
    /** The next chunk of decrypted data, or null once the server says goodbye. */
    read: async () => {
      for (;;) {
        const { type, content } = await openApp.open(await read());
        if (type === 23) return content;
        if (type === 21) { if (content[1] === 0) return null; throw refused(content[1]); }
        if (type === 22 && content[0] === 24) throw new TlsError('the server changed keys mid-answer, which everybyte does not support yet');
      }
    },
  };
}

/** @param {number} code @param {boolean} [early] it came in the clear, so in answer to our very first message */
const refused = (code, early) => new TlsError(
  code === 70 ? 'the server refused TLS 1.3, it only speaks something older'
    : early && code === 40 ? 'the server accepted nothing we offered, most likely because it stops at TLS 1.2'
    : `the server hung up during the handshake: ${ALERTS[code] ?? `alert ${code}`}`, { alert: code });
const whole = (b) => { const n = b.length < 4 ? 0 : 4 + ((b[1] << 16) | (b[2] << 8) | b[3]); return n && b.length >= n ? n : 0; };

/**
 * A record, and what was inside it if it was encrypted.
 * @typedef {{ dir: string, t: number, bytes: Uint8Array, index: number, encrypted: boolean, epoch?: string, sequence?: number, type?: number, content?: Uint8Array, messages?: any[] }} Played
 */

/**
 * Decrypt a recorded session from its raw records and its secrets. This is what
 * the web page runs: it is handed ciphertext and has to do the work itself.
 * @param {{ dir: string, t: number, bytes: Uint8Array }[]} records
 * @param {{ suite: number, secrets: Record<string, Uint8Array> }} session
 * @returns {Promise<Played[]>}
 */
export async function replay(records, { suite: id, secrets }) {
  const suite = SUITES[id];
  const cipher = async (name) => RecordCipher.create(suite, secrets[name]);
  const state = {
    out: { now: await cipher('clientHandshake'), next: await cipher('clientApplication'), buffer: new Uint8Array(0), epoch: 'handshake' },
    in: { now: await cipher('serverHandshake'), next: await cipher('serverApplication'), buffer: new Uint8Array(0), epoch: 'handshake' },
  };
  /** @type {Played[]} */ const out = [];
  for (const [index, rec] of records.entries()) {
    const side = state[rec.dir];
    if (rec.bytes[0] !== 23) { out.push({ ...rec, index, encrypted: false }); continue; }
    const sequence = side.now.sequence;
    const epoch = side.epoch;
    const { type, content } = await side.now.open(rec.bytes);
    /** @type {any[]} */
    const messages = [];
    if (type === 22) {
      side.buffer = concat(side.buffer, content);
      for (let n; (n = whole(side.buffer));) {
        const m = parseMessages(side.buffer.slice(0, n)).messages[0];
        messages.push(m);
        side.buffer = side.buffer.slice(n);
        if (m.type === 20) { side.now = side.next; side.epoch = 'application'; }
      }
    }
    out.push({ ...rec, index, encrypted: true, epoch, sequence, type, content, messages });
  }
  return out;
}
