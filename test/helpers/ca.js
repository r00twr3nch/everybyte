import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { concat, utf8 } from '../../src/core/bytes.js';

/** A certificate authority in sixty lines, so no private key ever has to live in this repository. */
const der = (tag, ...parts) => {
  const body = concat(...parts);
  const n = body.length;
  return concat([tag], n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255], body);
};
const seq = (...p) => der(0x30, ...p);
const oid = (dotted) => {
  const [a, b, ...rest] = dotted.split('.').map(Number);
  return der(0x06, [a * 40 + b, ...rest.flatMap((v) => { const out = [v & 127]; while ((v >>= 7)) out.unshift((v & 127) | 128); return out; })]);
};
const NAME = { CN: '2.5.4.3', O: '2.5.4.10' };
const dn = (n) => seq(...Object.entries(n).map(([k, v]) => der(0x31, seq(oid(NAME[k]), der(0x0c, utf8(v))))));
const time = (d) => der(0x18, utf8(d.toISOString().replace(/[-:T]|\.\d+/g, '')));
const ALG = { rsa: seq(oid('1.2.840.113549.1.1.11'), [5, 0]), ec: seq(oid('1.2.840.10045.4.3.2')) };
const ext = (id, critical, body) => seq(oid(id), critical ? [1, 1, 255] : [], der(0x04, body));

export const keyPair = (type) => (type === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ec', { namedCurve: type === 'p384' ? 'secp384r1' : 'prime256v1' }));

/** @param {{ subject: Record<string, string>, keys: any, issuer?: { subject: any, keys: any }, names?: string[], ca?: boolean, from?: Date, to?: Date }} options */
export function issue({ subject, keys, issuer, names = [], ca = false, from = new Date(Date.now() - 864e5), to = new Date(Date.now() + 864e5 * 30) }) {
  const by = issuer ?? { subject, keys };
  const alg = ALG[by.keys.privateKey.asymmetricKeyType];
  const tbs = seq(
    der(0xa0, [2, 1, 2]), der(0x02, [1], randomBytes(8)), alg, dn(by.subject), seq(time(from), time(to)), dn(subject),
    keys.publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(
      ext('2.5.29.19', true, seq(ca ? [1, 1, 255] : [])),
      ...(names.length ? [ext('2.5.29.17', false, seq(...names.map((n) => der(0x82, utf8(n)))))] : []),
    )),
  );
  const cert = seq(tbs, alg, der(0x03, [0], sign('sha256', tbs, by.keys.privateKey)));
  const pem = `-----BEGIN CERTIFICATE-----\n${Buffer.from(cert).toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  return { subject, keys, der: cert, pem, key: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

/** Root, intermediate and a leaf for `names`. */
export function chain(type, names, leaf = {}) {
  const root = issue({ subject: { CN: 'everybyte test root', O: 'everybyte' }, keys: keyPair(type), ca: true });
  const middle = issue({ subject: { CN: 'everybyte test intermediate' }, keys: keyPair(type), issuer: root, ca: true });
  const end = issue({ subject: { CN: names[0] }, keys: keyPair(type), issuer: middle, names, ...leaf });
  return { root, middle, end, pem: end.pem + middle.pem, key: end.key };
}
