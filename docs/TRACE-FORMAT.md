# What is in a trace

`everybyte example.com --json example.json` writes one JSON object. Byte strings are written as `"b64:"` followed by base64. `decode()` turns them back into `Uint8Array`, `encode()` does the reverse.

```js
import { readFileSync } from 'node:fs';
import { decode } from 'everybyte';
const trace = decode(JSON.parse(readFileSync('example.json', 'utf8')));
```

| Field | What it holds |
| --- | --- |
| `everybyte` | Version of this format, now `1` |
| `typed` | What went into the address bar |
| `url` | The address after the browser completed it |
| `capturedAt` | When, in ISO 8601 |
| `vantage` | Where from, in words. `--vantage` sets it |
| `dns` | `server`, `port`, and the raw `query` and `answer`. `null` when no name had to be looked up |
| `tcp` | `local` and `remote`, each with an `address` and a `port` |
| `tls` | See below. `null` for plain http |
| `plain` | `chunks`, only for plain http |
| `truncated` | `true` when recording stopped before the whole page had arrived |
| `marks` | Milliseconds since Enter: `dns`, `tcp`, `tls` and `http` as `[start, end]`, and `firstByte` |

Inside `tls`:

| Field | What it holds |
| --- | --- |
| `suite`, `group`, `alpn` | What both sides agreed on |
| `records` | Every TLS record in order: `dir` (`out` or `in`), `t` in milliseconds, and `bytes` exactly as they were on the wire |
| `secrets` | The client random, the shared secret and the traffic secrets, enough to decrypt this connection and no other |
| `trust` | Whether the chain was accepted, the `problems` if not, the names along the `path`, and the `root` |

There is no decrypted text in a trace. Whoever reads it decrypts it.

## Sharing one

Look at it first. It contains your local network address, the address of your DNS server, and everything the site sent you.
