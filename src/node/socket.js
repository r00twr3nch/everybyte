import { concat } from '../core/bytes.js';
import { recordSize } from '../core/tls.js';
import { TlsError } from '../core/client.js';

/**
 * TCP hands over bytes in whatever lumps it likes. This hands them on as whole TLS records.
 * @param {import('node:net').Socket} socket
 */
export function recordStream(socket) {
  /** @type {Uint8Array} */
  let buffer = new Uint8Array(0);
  /** @type {Error | null} */
  let failure = null;
  let wake = () => {};
  const fail = (e) => { failure ??= e; wake(); };
  socket.on('data', (/** @type {Buffer} */ chunk) => { buffer = concat(buffer, chunk); wake(); });
  socket.on('error', (e) => fail(e));
  socket.on('close', () => fail(new TlsError('the server closed the connection without a word')));
  return {
    send: (/** @type {Uint8Array} */ bytes) => { if (!socket.destroyed) socket.write(bytes); },
    receive: async () => {
      for (;;) {
        if (buffer.length && (buffer[0] < 20 || buffer[0] > 23)) throw new TlsError('something answered on this port, but it does not speak TLS');
        const size = recordSize(buffer);
        if (size && buffer.length >= size) {
          const out = buffer.slice(0, size);
          buffer = buffer.slice(size);
          return out;
        }
        if (failure) throw failure;
        await new Promise((resolve) => { wake = () => resolve(undefined); });
      }
    },
  };
}
