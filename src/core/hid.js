import { Reader } from './bytes.js';

/** USB HID usage ids (HID Usage Tables, keyboard page 0x07). */
const NAMED = { Enter: 0x28, Escape: 0x29, Backspace: 0x2a, Tab: 0x2b, ' ': 0x2c, '-': 0x2d, '/': 0x38, '.': 0x37, ':': 0x33 };

/** @param {string} key */
export function usage(key) {
  if (NAMED[key]) return NAMED[key];
  if (/^[a-z]$/i.test(key)) return 0x04 + key.toLowerCase().charCodeAt(0) - 97;
  if (/^[1-9]$/.test(key)) return 0x1e + Number(key) - 1;
  if (key === '0') return 0x27;
  return 0;
}

/** The 8 bytes a boot-protocol keyboard sends while `key` is held down. */
export const report = (key, { shift = false } = {}) => Uint8Array.of(shift ? 0x02 : 0, 0, usage(key), 0, 0, 0, 0, 0);

/** @param {Uint8Array} bytes */
export function parseReport(bytes) {
  const r = new Reader(bytes);
  r.u8('hid.modifiers', 'Modifier keys', (v) => (v ? 'Shift' : 'none held'));
  r.u8('hid.reserved', 'Reserved', () => '0');
  const code = r.u8('hid.key', 'Key 1', (v) => (v === 0x28 ? '0x28, Enter' : `0x${v.toString(16).padStart(2, '0')}`));
  r.take(5, 'hid.rest', 'Keys 2 to 6', 'nothing else held');
  return { code, fields: r.fields };
}
