/**
 * Everything in everybyte starts here: a cursor that reads bytes and remembers
 * what each one meant. Protocol parsers never return bare values, they leave a
 * trail of fields behind, and that trail is what the hex view draws.
 *
 * @typedef {object} Field
 * @property {string} key    Stable id, e.g. "dns.id". Explanations are looked up by it.
 * @property {string} name   Label as the spec calls it.
 * @property {number} start  First byte, relative to the packet.
 * @property {number} end    One past the last byte.
 * @property {string} [value]
 * @property {Field[]} [children]
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const utf8 = (/** @type {string} */ s) => encoder.encode(s);
export const text = (/** @type {Uint8Array} */ b) => decoder.decode(b);

/** @param {Uint8Array} b */
export const hex = (b, sep = '') => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(sep);

/** @param {string} s */
export function unhex(s) {
  const clean = s.replace(/[^0-9a-f]/gi, '');
  return Uint8Array.from({ length: clean.length / 2 }, (_, i) => parseInt(clean.slice(i * 2, i * 2 + 2), 16));
}

/** @param {(Uint8Array | number[])[]} parts */
export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const u8 = (/** @type {number} */ n) => [n & 255];
export const u16 = (/** @type {number} */ n) => [(n >>> 8) & 255, n & 255];
export const u24 = (/** @type {number} */ n) => [(n >>> 16) & 255, (n >>> 8) & 255, n & 255];
export const u32 = (/** @type {number} */ n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** Length-prefixed vector, the shape TLS puts almost everything in. */
export const vec8 = (...parts) => { const b = concat(...parts); return concat(u8(b.length), b); };
export const vec16 = (...parts) => { const b = concat(...parts); return concat(u16(b.length), b); };
export const vec24 = (...parts) => { const b = concat(...parts); return concat(u24(b.length), b); };

export function random(/** @type {number} */ n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

/** @param {Uint8Array} b */
export function toBase64(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
/** @param {string} s */
export const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** @param {Uint8Array} a @param {Uint8Array} b */
export function equal(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export class Reader {
  /** @param {Uint8Array} bytes */
  constructor(bytes, start = 0, end = bytes.length) {
    this.bytes = bytes;
    this.at = start;
    this.end = end;
    /** @type {Field[]} */
    this.fields = [];
    this.scope = this.fields;
  }

  get left() { return this.end - this.at; }

  /** @param {number} n */
  need(n) {
    if (this.at + n > this.end) throw new RangeError(`truncated: wanted ${n} bytes at offset ${this.at}, ${this.left} left`);
  }

  /** Read n bytes. With a key, record them as a field. */
  take(n, key, name, value) {
    this.need(n);
    const start = this.at;
    this.at += n;
    const slice = this.bytes.subarray(start, this.at);
    if (key) this.mark(key, name, start, typeof value === 'function' ? value(slice) : value);
    return slice;
  }

  mark(key, name, start, value) {
    /** @type {Field} */
    const field = { key, name, start, end: this.at };
    if (value !== undefined) field.value = String(value);
    this.scope.push(field);
    return field;
  }

  /** Read a big-endian integer. `show` turns the number into its label. */
  int(n, key, name, show = (/** @type {number} */ v) => String(v)) {
    this.need(n);
    const start = this.at;
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + this.bytes[this.at++];
    if (key) this.mark(key, name, start, show(v));
    return v;
  }
  u8(key, name, show) { return this.int(1, key, name, show); }
  u16(key, name, show) { return this.int(2, key, name, show); }
  u24(key, name, show) { return this.int(3, key, name, show); }
  u32(key, name, show) { return this.int(4, key, name, show); }

  /** Everything read inside `fn` becomes a child of one parent field. */
  group(key, name, fn) {
    /** @type {Field} */
    const field = { key, name, start: this.at, end: this.at, children: [] };
    this.scope.push(field);
    const outer = this.scope;
    this.scope = field.children;
    try {
      const value = fn(field);
      return value;
    } finally {
      this.scope = outer;
      field.end = this.at;
      if (!field.children.length) delete field.children;
    }
  }

  /** Run `fn` with the readable window clamped to the next n bytes. */
  within(n, fn) {
    this.need(n);
    const outer = this.end;
    this.end = this.at + n;
    try {
      const value = fn();
      this.at = this.end;
      return value;
    } finally { this.end = outer; }
  }
}

/** Depth-first walk that yields only leaves, in byte order. @param {Field[]} fields @returns {Field[]} */
export const leaves = (fields) => fields.flatMap((f) => (f.children ? leaves(f.children) : [f]));

/** Shift a field tree, for when a payload is embedded in a larger packet. @param {Field[]} fields */
export const shift = (fields, by) => fields.map((f) => ({
  ...f, start: f.start + by, end: f.end + by, ...(f.children && { children: shift(f.children, by) }),
}));
