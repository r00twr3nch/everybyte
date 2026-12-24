import tls from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { covers, nameText, parseCertificate } from '../core/x509.js';

let store;
const roots = () => (store ??= (/** @type {any} */ (tls).getCACertificates?.('default') ?? tls.rootCertificates).map((pem) => new X509Certificate(pem)));

/**
 * Walk from the server's certificate up to a root this machine already trusts.
 * @param {ReturnType<typeof parseCertificate>[]} certificates in the order the server sent them
 * @param {string} host
 * @param {{ extraRoots?: Uint8Array[], now?: Date }} [options]
 * @returns {import('../core/trace.js').Trust}
 */
export function judge(certificates, host, { extraRoots = [], now = new Date() } = {}) {
  const problems = [];
  const leaf = certificates[0];
  if (!covers(leaf.names, host)) problems.push(`the certificate is for ${leaf.names.slice(0, 3).join(', ') || nameText(leaf.subject)}, not ${host}`);
  for (const c of certificates) {
    if (now > c.validity.to) problems.push(`the certificate for ${nameText(c.subject)} expired on ${c.validity.to.toISOString().slice(0, 10)}`);
    if (now < c.validity.from) problems.push(`the certificate for ${nameText(c.subject)} is not valid before ${c.validity.from.toISOString().slice(0, 10)}`);
  }
  const sent = certificates.map((c) => new X509Certificate(c.der));
  const trusted = [...extraRoots.map((d) => new X509Certificate(d)), ...roots()];
  const signed = (child, parent) => child.checkIssued(parent) && child.verify(parent.publicKey);
  const path = [nameText(leaf.subject)];
  let current = sent[0];
  let root = null;
  for (let depth = 0; depth < 8 && !root; depth++) {
    const anchor = trusted.find((r) => signed(current, r) || r.fingerprint256 === current.fingerprint256);
    if (anchor) { root = parseCertificate(new Uint8Array(anchor.raw)); break; }
    const next = sent.find((c) => c !== current && c.ca && signed(current, c));
    if (!next) break;
    path.push(nameText(parseCertificate(new Uint8Array(next.raw)).subject));
    current = next;
  }
  if (root) { const name = nameText(root.subject); if (path.at(-1) !== name) path.push(name); }
  else problems.push('nobody this machine trusts has vouched for this certificate');
  return { ok: !problems.length, problems, path, root: root && { name: nameText(root.subject), der: root.der } };
}
